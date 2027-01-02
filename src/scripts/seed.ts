import "dotenv/config";
import { Types } from "mongoose";
import { getAuth } from "../config/auth.js";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { env } from "../config/env.js";
import { DepartmentDocument, DepartmentModel } from "../modules/departments/department.model.js";
import { DoctorModel } from "../modules/doctors/doctor.model.js";
import { ACTIVE_APPOINTMENT_STATUSES, AppointmentModel } from "../modules/appointments/appointment.model.js";
import { SlotModel } from "../modules/slots/slot.model.js";
import { UserModel } from "../modules/users/user.model.js";
import { todayInDhaka, toMinutes } from "../utils/dateTime.js";
import { departmentSeeds, doctorSeeds } from "./catalog-seed-data.js";

interface RawSeedSlot {
  _id: Types.ObjectId;
  doctorId: Types.ObjectId | string;
  date: string;
  startTime: string;
  endTime: string;
  consultationMode: "ONLINE" | "IN_PERSON";
  isBooked: boolean;
  isActive: boolean;
  createdAt: Date | string;
}

interface RawSeedSlotCollection {
  find(filter: Record<string, unknown>): { toArray(): Promise<RawSeedSlot[]> };
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { upsert?: boolean },
  ): Promise<{ upsertedCount: number; modifiedCount: number }>;
}

function rawSeedSlots(): RawSeedSlotCollection {
  return SlotModel.collection as unknown as RawSeedSlotCollection;
}

function normalizeName(value: string) {
  return value.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
}

function portraitUrl(gender: "MALE" | "FEMALE", index: number) {
  return `https://randomuser.me/api/portraits/${gender === "FEMALE" ? "women" : "men"}/${index}.jpg`;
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

  for (const seed of doctorSeeds) {
    const department = departmentsBySlug.get(seed.departmentSlug);
    if (!department) throw new Error(`Missing department for demo doctor "${seed.name}".`);

    const emailName = seed.name
      .replace(/^Dr\.\s*/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ".");
    const email = `${emailName}@caresync.demo`;
    const image = portraitUrl(seed.gender, seed.portraitIndex);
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
        existing.email.endsWith("@caresync.demo")
      ) {
        if (existing.gender !== seed.gender || existing.image !== image) {
          const result = await DoctorModel.updateOne(
            { _id: existing._id, email },
            { $set: { gender: seed.gender, image } },
          );
          if (result.modifiedCount) demoProfilesUpdated += 1;
        }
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
  }

  return { inserted, demoProfilesUpdated, skipped };
}

async function migrateLegacyDemoGenders() {
  const legacyPortraitGenders = new Map<string, "MALE" | "FEMALE">([
    ["photo-1559839734-2b71ea197ec2", "FEMALE"],
    ["photo-1612349317150-e413f6a5b16d", "MALE"],
  ]);
  const legacyDoctors = await DoctorModel.find({
    email: /@caresync\.demo$/i,
    gender: { $exists: false },
    image: { $in: [...legacyPortraitGenders.keys()].map((id) => `https://images.unsplash.com/${id}?w=800&q=80&auto=format&fit=crop`) },
  })
    .select("_id email gender image")
    .lean();
  let updated = 0;

  for (const doctor of legacyDoctors) {
    const portraitId = [...legacyPortraitGenders.keys()].find((id) => doctor.image?.includes(id));
    const gender = portraitId ? legacyPortraitGenders.get(portraitId) : undefined;
    if (!gender || !doctor.image) continue;
    const result = await DoctorModel.updateOne(
      { _id: doctor._id, email: doctor.email, gender: { $exists: false }, image: doctor.image },
      { $set: { gender } },
    );
    updated += result.modifiedCount;
  }

  return updated;
}

async function refreshLegacyDemoPortraits() {
  const seededLicenses = doctorSeeds.map((seed) => seed.medicalLicenseNumber);
  const legacyDoctors = await DoctorModel.find({
    email: /@caresync\.demo$/i,
    gender: { $in: ["MALE", "FEMALE"] },
    medicalLicenseNumber: { $nin: seededLicenses },
  })
    .select("_id email gender image")
    .sort({ _id: 1 })
    .lean();
  const nextIndex: Record<"MALE" | "FEMALE", number> = {
    MALE: Math.max(...doctorSeeds.filter((seed) => seed.gender === "MALE").map((seed) => seed.portraitIndex)) + 1,
    FEMALE: Math.max(...doctorSeeds.filter((seed) => seed.gender === "FEMALE").map((seed) => seed.portraitIndex)) + 1,
  };
  let updated = 0;

  for (const doctor of legacyDoctors) {
    if (doctor.gender !== "MALE" && doctor.gender !== "FEMALE") continue;
    const index = nextIndex[doctor.gender];
    if (index > 99) {
      throw new Error(`No unused randomuser portrait index remains for ${doctor.gender.toLowerCase()} demo doctors.`);
    }
    nextIndex[doctor.gender] += 1;
    const image = portraitUrl(doctor.gender, index);
    if (doctor.image === image) continue;
    const result = await DoctorModel.updateOne(
      { _id: doctor._id, email: doctor.email, gender: doctor.gender },
      { $set: { image } },
    );
    updated += result.modifiedCount;
  }

  return updated;
}

async function seedDemoAvailability() {
  const [year, month, day] = todayInDhaka().split("-").map(Number);
  const dates = [1, 2, 3, 4, 5, 6, 7].map((offset) =>
    new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10),
  );
  const templates = [
    { startTime: "09:00", endTime: "09:30", consultationMode: "ONLINE" as const },
    { startTime: "10:00", endTime: "10:30", consultationMode: "ONLINE" as const },
    { startTime: "11:00", endTime: "11:30", consultationMode: "IN_PERSON" as const },
    { startTime: "15:00", endTime: "15:30", consultationMode: "ONLINE" as const },
  ];
  let inserted = 0;
  let duplicateSlotsDeactivated = 0;
  let overlappingSlotsSkipped = 0;

  const doctors = await DoctorModel.find({
    email: /@caresync\.demo$/i,
    verificationStatus: "APPROVED",
  })
    .select("_id userId consultationModes consultationFee")
    .lean();
  for (const doctor of doctors) {
    for (const date of dates) {
      const doctorIdFilter = { $in: [doctor._id, String(doctor._id)] };
      const dateSlots = await rawSeedSlots()
        .find({ doctorId: doctorIdFilter, date })
        .toArray();

      for (const slot of templates.filter((item) => doctor.consultationModes.includes(item.consultationMode))) {
        const exactSlots = dateSlots.filter(
          (existing) =>
            existing.startTime === slot.startTime &&
            existing.endTime === slot.endTime &&
            existing.consultationMode === slot.consultationMode,
        );
        const activeExactSlots = exactSlots.filter((existing) => existing.isActive);
        const legacyStringSlots = activeExactSlots
          .filter((existing) => typeof existing.doctorId === "string")
          .sort(
            (left, right) =>
              new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
          );
        const oldestLegacyString = legacyStringSlots[0];

        if (oldestLegacyString && !exactSlots.some((existing) => existing.isBooked)) {
          const legacyCreatedAt = new Date(oldestLegacyString.createdAt).getTime();
          const seedCreatedDuplicates = activeExactSlots.filter(
            (existing) =>
              typeof existing.doctorId !== "string" &&
              new Date(existing.createdAt).getTime() > legacyCreatedAt,
          );
          for (const duplicate of seedCreatedDuplicates) {
            const activeAppointment = await AppointmentModel.exists({
              slotId: duplicate._id,
              status: { $in: ACTIVE_APPOINTMENT_STATUSES },
            });
            if (activeAppointment) continue;
            const result = await rawSeedSlots().updateOne(
              { _id: duplicate._id, isActive: true, isBooked: false },
              { $set: { isActive: false } },
            );
            duplicateSlotsDeactivated += result.modifiedCount;
            if (result.modifiedCount) duplicate.isActive = false;
          }
        }

        if (exactSlots.length) continue;
        const candidateStart = toMinutes(slot.startTime);
        const candidateEnd = toMinutes(slot.endTime);
        const overlapsExisting = dateSlots.some((existing) => {
          if (!existing.isActive) return false;
          return candidateStart < toMinutes(existing.endTime) && candidateEnd > toMinutes(existing.startTime);
        });
        if (overlapsExisting) {
          overlappingSlotsSkipped += 1;
          continue;
        }

        const result = await rawSeedSlots().updateOne(
          {
            doctorId: doctorIdFilter,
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
        if (result.upsertedCount) {
          dateSlots.push({
            _id: new Types.ObjectId(),
            doctorId: doctor._id,
            date,
            startTime: slot.startTime,
            endTime: slot.endTime,
            consultationMode: slot.consultationMode,
            isBooked: false,
            isActive: true,
            createdAt: new Date(),
          });
        }
      }
    }
  }
  return { inserted, duplicateSlotsDeactivated, overlappingSlotsSkipped };
}

async function run() {
  await connectDatabase(env.mongoUri, env.mongoDbName);
  try {
    await ensureAdmin();
    const departments = await seedDepartments();
    const normalizedReferences = await normalizeLegacyDepartmentReferences();
    const doctors = await seedDoctors(departments.bySlug);
    const legacyGendersUpdated = await migrateLegacyDemoGenders();
    const legacyPortraitsUpdated = await refreshLegacyDemoPortraits();
    const availability = await seedDemoAvailability();
    console.log(
      `Catalog seed complete. Departments added: ${departments.inserted}; legacy department references normalized: ${normalizedReferences}; demo doctors inserted: ${doctors.inserted}; legacy genders migrated: ${legacyGendersUpdated}; demo portraits updated: ${doctors.demoProfilesUpdated + legacyPortraitsUpdated}; existing doctor profiles skipped: ${doctors.skipped}; demo appointment slots added: ${availability.inserted}; duplicate demo slots deactivated: ${availability.duplicateSlotsDeactivated}; overlapping demo slots skipped: ${availability.overlappingSlotsSkipped}.`,
    );
  } finally {
    await disconnectDatabase();
  }
}

run().catch((error: unknown) => {
  console.error("Seed failed:", error);
  process.exitCode = 1;
});
