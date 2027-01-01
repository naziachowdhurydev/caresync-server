import "dotenv/config";
import { Types } from "mongoose";
import { getAuth } from "../config/auth.js";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { env } from "../config/env.js";
import { DepartmentDocument, DepartmentModel } from "../modules/departments/department.model.js";
import { DoctorModel } from "../modules/doctors/doctor.model.js";
import { SlotModel } from "../modules/slots/slot.model.js";
import { UserModel } from "../modules/users/user.model.js";
import { todayInDhaka } from "../utils/dateTime.js";
import { departmentSeeds, doctorSeeds } from "./catalog-seed-data.js";

function normalizeName(value: string) {
  return value.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
}

async function ensureAdmin() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const name = process.env.SEED_ADMIN_NAME?.trim() || "CareSync Admin";

  if (!email || !password) {
    console.log("Skipping admin seed (SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD not set).");
    return;
  }

  const existing = await UserModel.findOne({ email }).lean();
  if (existing) {
    console.log("Admin seed skipped; the configured account already exists.");
    return;
  }

  await getAuth().api.signUpEmail({ body: { name, email, password, role: "USER" } });
  const created = await UserModel.findOne({ email }).lean();
  if (!created) throw new Error("Better Auth created no user for the configured admin account.");

  const promotion = await UserModel.updateOne(
    { _id: created._id, role: "USER" },
    { $set: { role: "ADMIN", status: "ACTIVE" } },
  );
  if (promotion.modifiedCount !== 1) {
    throw new Error("The new admin account could not be promoted safely.");
  }
  console.log("Initial admin account created.");
}

async function seedDepartments() {
  const existing = await DepartmentModel.find().lean();
  const nameKeys = new Set(
    existing.flatMap((department) => [department.name, department.slug].map(normalizeName)),
  );
  const slugMap = new Map(existing.map((department) => [department.slug, department]));
  let inserted = 0;

  for (const seed of departmentSeeds) {
    const recognizedNames = [seed.name, ...seed.aliases].map(normalizeName);
    const match = existing.find(
      (department) =>
        department.slug === seed.slug ||
        recognizedNames.includes(normalizeName(department.name)) ||
        recognizedNames.includes(normalizeName(department.slug)),
    );
    if (match) {
      slugMap.set(seed.slug, match);
      continue;
    }
    if (nameKeys.has(normalizeName(seed.name)) || nameKeys.has(normalizeName(seed.slug))) continue;

    const department = await DepartmentModel.findOneAndUpdate(
      { slug: seed.slug },
      {
        $setOnInsert: {
          name: seed.name,
          slug: seed.slug,
          description: seed.description,
          icon: seed.icon,
          ...(seed.imageUrl ? { imageUrl: seed.imageUrl } : {}),
          isActive: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
    if (!department) throw new Error(`Failed to seed department "${seed.name}".`);
    slugMap.set(seed.slug, department);
    nameKeys.add(normalizeName(seed.name));
    nameKeys.add(normalizeName(seed.slug));
    inserted += 1;
  }

  const current = await DepartmentModel.find().lean();
  for (const seed of departmentSeeds) {
    const recognizedNames = [seed.name, ...seed.aliases].map(normalizeName);
    const department =
      current.find((candidate) => candidate.slug === seed.slug) ??
      current.find(
        (candidate) =>
          recognizedNames.includes(normalizeName(candidate.name)) ||
          recognizedNames.includes(normalizeName(candidate.slug)),
      );
    if (department) slugMap.set(seed.slug, department);
  }

  return { inserted, bySlug: slugMap };
}

async function normalizeLegacyDepartmentReferences() {
  const departments = await DepartmentModel.find().select("_id").lean();
  let normalized = 0;
  for (const department of departments) {
    const result = await DoctorModel.collection.updateMany(
      { departmentId: String(department._id) },
      { $set: { departmentId: department._id } },
    );
    normalized += result.modifiedCount;
  }
  return normalized;
}

async function seedDoctors(
  departmentsBySlug: Map<string, Pick<DepartmentDocument, "name"> & { _id: Types.ObjectId }>,
) {
  let inserted = 0;
  let demoProfilesUpdated = 0;
  let skipped = 0;
  const demoDoctorIds: Types.ObjectId[] = [];

  for (const seed of doctorSeeds) {
    const department = departmentsBySlug.get(seed.departmentSlug);
    if (!department) throw new Error(`Missing department for demo doctor "${seed.name}".`);

    const emailName = seed.name
      .replace(/^Dr\.\s*/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ".");
    const email = `${emailName}@caresync.demo`;
    const image = `https://randomuser.me/api/portraits/${seed.gender === "FEMALE" ? "women" : "men"}/${seed.portraitIndex}.jpg`;
    const demoUserId = `demo-catalog:${email}`;
    const existing = await DoctorModel.findOne({
      $or: [
        { email },
        { medicalLicenseNumber: seed.medicalLicenseNumber },
        { userId: demoUserId },
      ],
    }).lean();

    if (existing) {
      if (
        existing.email.toLowerCase() === email &&
        existing.medicalLicenseNumber === seed.medicalLicenseNumber &&
        existing.email.endsWith("@caresync.demo")
      ) {
        if (existing.gender !== seed.gender || existing.image !== image) {
          const result = await DoctorModel.updateOne(
            { _id: existing._id, email, medicalLicenseNumber: seed.medicalLicenseNumber },
            { $set: { gender: seed.gender, image } },
          );
          if (result.modifiedCount) demoProfilesUpdated += 1;
        }
        demoDoctorIds.push(existing._id);
      }
      skipped += 1;
      continue;
    }

    const result = await DoctorModel.updateOne(
      { userId: demoUserId },
      {
        $setOnInsert: {
          userId: demoUserId,
          name: seed.name,
          email,
          image,
          gender: seed.gender,
          departmentId: department._id,
          departmentName: department.name,
          specialties: seed.specialties,
          qualifications: seed.qualifications,
          experienceYears: seed.experienceYears,
          medicalLicenseNumber: seed.medicalLicenseNumber,
          consultationFee: seed.consultationFee,
          clinicAffiliation: "CareSync Demo Clinic",
          location: seed.location,
          consultationModes: seed.consultationModes,
          bio: seed.bio,
          ratingAverage: 0,
          ratingCount: 0,
          verificationStatus: "APPROVED",
          isFeatured: false,
        },
      },
      { upsert: true },
    );
    if (result.upsertedCount === 1) inserted += 1;
    else skipped += 1;
    const doctorId =
      result.upsertedId ??
      (await DoctorModel.findOne({ userId: demoUserId }).select("_id").lean())?._id;
    if (doctorId) demoDoctorIds.push(doctorId);
  }

  return { inserted, demoProfilesUpdated, skipped, demoDoctorIds };
}

async function seedDemoAvailability(doctorIds: Types.ObjectId[]) {
  if (!doctorIds.length) return 0;
  const [year, month, day] = todayInDhaka().split("-").map(Number);
  const dates = [1, 2, 3].map((offset) =>
    new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10),
  );
  const templates = [
    { startTime: "09:00", endTime: "09:30", consultationMode: "ONLINE" as const },
    { startTime: "10:00", endTime: "10:30", consultationMode: "ONLINE" as const },
    { startTime: "11:00", endTime: "11:30", consultationMode: "IN_PERSON" as const },
    { startTime: "15:00", endTime: "15:30", consultationMode: "ONLINE" as const },
  ];
  let inserted = 0;

  const doctors = await DoctorModel.find({ _id: { $in: doctorIds } })
    .select("_id userId consultationModes consultationFee")
    .lean();
  for (const doctor of doctors) {
    for (const date of dates) {
      for (const slot of templates.filter((item) => doctor.consultationModes.includes(item.consultationMode))) {
        const result = await SlotModel.updateOne(
          {
            doctorId: doctor._id,
            date,
            startTime: slot.startTime,
            endTime: slot.endTime,
            consultationMode: slot.consultationMode,
          },
          {
            $setOnInsert: {
              doctorId: doctor._id,
              doctorUserId: doctor.userId,
              date,
              startTime: slot.startTime,
              endTime: slot.endTime,
              consultationMode: slot.consultationMode,
              fee: doctor.consultationFee,
              isBooked: false,
              isActive: true,
            },
          },
          { upsert: true },
        );
        inserted += result.upsertedCount;
      }
    }
  }
  return inserted;
}

async function run() {
  await connectDatabase(env.mongoUri, env.mongoDbName);
  try {
    await ensureAdmin();
    const departments = await seedDepartments();
    const normalizedReferences = await normalizeLegacyDepartmentReferences();
    const doctors = await seedDoctors(departments.bySlug);
    const slotsAdded = await seedDemoAvailability(doctors.demoDoctorIds);
    console.log(
      `Catalog seed complete. Departments added: ${departments.inserted}; legacy department references normalized: ${normalizedReferences}; demo doctors inserted: ${doctors.inserted}; legacy demo profiles updated with gender and portrait: ${doctors.demoProfilesUpdated}; existing doctor profiles skipped: ${doctors.skipped}; demo appointment slots added: ${slotsAdded}.`,
    );
  } finally {
    await disconnectDatabase();
  }
}

run().catch((error: unknown) => {
  console.error("Seed failed:", error);
  process.exitCode = 1;
});
