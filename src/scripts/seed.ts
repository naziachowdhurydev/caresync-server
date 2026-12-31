import "dotenv/config";
import mongoose from "mongoose";
import { getAuth } from "../config/auth.js";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { env } from "../config/env.js";
import { DepartmentModel } from "../modules/departments/department.model.js";
import { DoctorModel } from "../modules/doctors/doctor.model.js";
import { SlotModel } from "../modules/slots/slot.model.js";
import { ReviewModel } from "../modules/reviews/review.model.js";
import { UserModel } from "../modules/users/user.model.js";

const departments = [
  { name: "Cardiology", slug: "cardiology", description: "Heart and cardiovascular care from trusted specialists.", icon: "HeartPulse", imageUrl: "https://images.unsplash.com/photo-1628348068343-c6a848d2b6dd?w=1200&q=80&auto=format&fit=crop" },
  { name: "Neurology", slug: "neurology", description: "Expert care for brain, nerve, and neurological conditions.", icon: "Brain", imageUrl: "https://images.unsplash.com/photo-1559757175-5700dde675bc?w=1200&q=80&auto=format&fit=crop" },
  { name: "Pediatrics", slug: "pediatrics", description: "Compassionate healthcare for infants, children, and teens.", icon: "Baby", imageUrl: "https://images.unsplash.com/photo-1632053001332-5f09e8e6c13f?w=1200&q=80&auto=format&fit=crop" },
  { name: "Dermatology", slug: "dermatology", description: "Skin, hair, and nail treatments with modern care plans.", icon: "Sparkles", imageUrl: "https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?w=1200&q=80&auto=format&fit=crop" },
  { name: "Orthopedics", slug: "orthopedics", description: "Bone, joint, and mobility care for active, pain-free living.", icon: "Bone", imageUrl: "https://images.unsplash.com/photo-1666214280391-8ff5bd3c0bf0?w=1200&q=80&auto=format&fit=crop" },
  { name: "General Medicine", slug: "general-medicine", description: "Primary care, prevention, and everyday health support.", icon: "Stethoscope", imageUrl: "https://images.unsplash.com/photo-1666214280557-f1b5022eb634?w=1200&q=80&auto=format&fit=crop" },
];

const doctorSeeds = [
  { name: "Dr. Ayesha Rahman", email: "ayesha.rahman@caresync.demo", dept: "cardiology", specialties: ["Interventional Cardiology"], qualifications: ["MBBS", "FCPS (Cardiology)"], experienceYears: 12, license: "BMDC-C-10231", fee: 1800, location: "Dhaka", modes: ["ONLINE", "IN_PERSON"], ratingAverage: 4.9, ratingCount: 128, image: "https://images.unsplash.com/photo-1559839734-2b71ea197ec2?w=800&q=80&auto=format&fit=crop", bio: "Cardiologist focused on preventive heart care and evidence-based treatment." },
  { name: "Dr. Mahir Hasan", email: "mahir.hasan@caresync.demo", dept: "cardiology", specialties: ["Heart Failure"], qualifications: ["MBBS", "MD (Cardiology)"], experienceYears: 9, license: "BMDC-C-10452", fee: 1500, location: "Chattogram", modes: ["ONLINE", "IN_PERSON"], ratingAverage: 4.7, ratingCount: 86, image: "https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?w=800&q=80&auto=format&fit=crop", bio: "Helps patients manage hypertension and long-term cardiac conditions." },
  { name: "Dr. Nusrat Jahan", email: "nusrat.jahan@caresync.demo", dept: "neurology", specialties: ["Migraine", "Stroke Care"], qualifications: ["MBBS", "FCPS (Neurology)"], experienceYears: 11, license: "BMDC-N-11002", fee: 1700, location: "Dhaka", modes: ["ONLINE", "IN_PERSON"], ratingAverage: 4.8, ratingCount: 94, image: "https://images.unsplash.com/photo-1594824476967-48c8b964273f?w=800&q=80&auto=format&fit=crop", bio: "Neurologist with a calm, patient-first approach to complex conditions." },
  { name: "Dr. Rezaul Karim", email: "rezaul.karim@caresync.demo", dept: "neurology", specialties: ["Epilepsy"], qualifications: ["MBBS", "MD (Neurology)"], experienceYears: 15, license: "BMDC-N-10881", fee: 2000, location: "Sylhet", modes: ["ONLINE"], ratingAverage: 4.6, ratingCount: 73, image: "https://images.unsplash.com/photo-1622253692010-333f2da6031d?w=800&q=80&auto=format&fit=crop", bio: "Specialist in seizure disorders and neurological diagnostics." },
  { name: "Dr. Farzana Akter", email: "farzana.akter@caresync.demo", dept: "pediatrics", specialties: ["Child Nutrition"], qualifications: ["MBBS", "DCH"], experienceYears: 8, license: "BMDC-P-12011", fee: 1200, location: "Dhaka", modes: ["ONLINE", "IN_PERSON"], ratingAverage: 4.9, ratingCount: 141, image: "https://images.unsplash.com/photo-1651008376811-b90baee60c1f?w=800&q=80&auto=format&fit=crop", bio: "Pediatrician dedicated to healthy growth and family guidance." },
  { name: "Dr. Imran Hossain", email: "imran.hossain@caresync.demo", dept: "pediatrics", specialties: ["Neonatal Care"], qualifications: ["MBBS", "FCPS (Pediatrics)"], experienceYears: 13, license: "BMDC-P-11870", fee: 1600, location: "Rajshahi", modes: ["IN_PERSON"], ratingAverage: 4.7, ratingCount: 65, image: "https://images.unsplash.com/photo-1537368910025-700350fe46c7?w=800&q=80&auto=format&fit=crop", bio: "Experienced in newborn care and childhood respiratory issues." },
  { name: "Dr. Samiha Chowdhury", email: "samiha.chowdhury@caresync.demo", dept: "dermatology", specialties: ["Cosmetic Dermatology"], qualifications: ["MBBS", "DDV"], experienceYears: 7, license: "BMDC-D-13021", fee: 1400, location: "Dhaka", modes: ["ONLINE", "IN_PERSON"], ratingAverage: 4.8, ratingCount: 109, image: "https://images.unsplash.com/photo-1614608682850-e0d6ed316d47?w=800&q=80&auto=format&fit=crop", bio: "Dermatologist helping patients with acne, skin health, and confidence." },
  { name: "Dr. Tanvir Alam", email: "tanvir.alam@caresync.demo", dept: "dermatology", specialties: ["Clinical Dermatology"], qualifications: ["MBBS", "FCPS (Dermatology)"], experienceYears: 10, license: "BMDC-D-12990", fee: 1500, location: "Khulna", modes: ["ONLINE"], ratingAverage: 4.5, ratingCount: 52, image: "https://images.unsplash.com/photo-1612531386530-97286d97c2d2?w=800&q=80&auto=format&fit=crop", bio: "Treats chronic skin conditions with practical, long-term plans." },
  { name: "Dr. Lubna Siddiqua", email: "lubna.siddiqua@caresync.demo", dept: "orthopedics", specialties: ["Sports Injury"], qualifications: ["MBBS", "MS (Ortho)"], experienceYears: 9, license: "BMDC-O-14010", fee: 1600, location: "Dhaka", modes: ["ONLINE", "IN_PERSON"], ratingAverage: 4.7, ratingCount: 77, image: "https://images.unsplash.com/photo-1527613426441-4da17471b66d?w=800&q=80&auto=format&fit=crop", bio: "Orthopedic specialist focused on mobility, recovery, and pain relief." },
  { name: "Dr. Kamrul Islam", email: "kamrul.islam@caresync.demo", dept: "orthopedics", specialties: ["Joint Replacement"], qualifications: ["MBBS", "FCPS (Ortho)"], experienceYears: 16, license: "BMDC-O-13880", fee: 1900, location: "Chattogram", modes: ["IN_PERSON"], ratingAverage: 4.6, ratingCount: 61, image: "https://images.unsplash.com/photo-1622902046580-2b47f47f5471?w=800&q=80&auto=format&fit=crop", bio: "Experienced surgeon for joint and bone-related conditions." },
  { name: "Dr. Nadia Sultana", email: "nadia.sultana@caresync.demo", dept: "general-medicine", specialties: ["Internal Medicine"], qualifications: ["MBBS", "FCPS (Medicine)"], experienceYears: 10, license: "BMDC-G-15001", fee: 1000, location: "Dhaka", modes: ["ONLINE", "IN_PERSON"], ratingAverage: 4.8, ratingCount: 132, image: "https://images.unsplash.com/photo-1618498082410-b4aa22193b38?w=800&q=80&auto=format&fit=crop", bio: "Primary care physician for everyday health concerns and prevention." },
  { name: "Dr. Arif Mahmud", email: "arif.mahmud@caresync.demo", dept: "general-medicine", specialties: ["Family Medicine"], qualifications: ["MBBS", "MPH"], experienceYears: 6, license: "BMDC-G-15220", fee: 900, location: "Sylhet", modes: ["ONLINE", "IN_PERSON"], ratingAverage: 4.6, ratingCount: 58, image: "https://images.unsplash.com/photo-1623854767648-e7bb8009f0db?w=800&q=80&auto=format&fit=crop", bio: "Family doctor focused on practical, preventive healthcare." },
];

async function ensureAdmin() {
  const auth = getAuth();
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  const name = process.env.SEED_ADMIN_NAME || "CareSync Admin";

  if (!email || !password) {
    console.log("Skipping admin seed (SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD not set).");
    return;
  }

  const existing = await UserModel.findOne({ email: email.toLowerCase() }).lean();
  if (existing) {
    await UserModel.updateOne({ _id: existing._id }, { $set: { role: "ADMIN", status: "ACTIVE", name } });
    console.log("Admin user ensured:", email);
    return;
  }

  try {
    await auth.api.signUpEmail({ body: { name, email, password, role: "USER" } });
  } catch (error) {
    console.log("Admin signup via Better Auth failed (may already exist):", (error as Error).message);
  }

  await UserModel.updateOne({ email: email.toLowerCase() }, { $set: { role: "ADMIN", status: "ACTIVE", name } });
  console.log("Admin user seeded:", email);
}

async function run() {
  await connectDatabase(env.mongoUri, env.mongoDbName);
  await ensureAdmin();

  for (const dept of departments) {
    await DepartmentModel.updateOne({ slug: dept.slug }, { $set: dept }, { upsert: true });
  }
  const deptDocs = await DepartmentModel.find().lean();
  const deptMap = new Map(deptDocs.map((d) => [d.slug, d]));

  for (const doc of doctorSeeds) {
    const dept = deptMap.get(doc.dept);
    if (!dept) continue;

    let user = await UserModel.findOne({ email: doc.email }).lean();
    if (!user) {
      // Create auth account for doctor; password is demo-only.
      try {
        const auth = getAuth();
        await auth.api.signUpEmail({
          body: { name: doc.name, email: doc.email, password: "Doctor123", role: "OPERATOR" },
        });
      } catch {
        // ignore if exists
      }
      user = await UserModel.findOne({ email: doc.email }).lean();
    }
    if (!user) continue;

    await UserModel.updateOne({ _id: user._id }, { $set: { role: "OPERATOR", image: doc.image, status: "ACTIVE" } });

    await DoctorModel.updateOne(
      { userId: String(user._id) },
      {
        $set: {
          userId: String(user._id),
          name: doc.name,
          email: doc.email,
          image: doc.image,
          departmentId: dept._id,
          departmentName: dept.name,
          specialties: doc.specialties,
          qualifications: doc.qualifications,
          experienceYears: doc.experienceYears,
          medicalLicenseNumber: doc.license,
          consultationFee: doc.fee,
          clinicAffiliation: "CareSync Partner Clinic",
          location: doc.location,
          consultationModes: doc.modes,
          bio: doc.bio,
          ratingAverage: doc.ratingAverage,
          ratingCount: doc.ratingCount,
          verificationStatus: "APPROVED",
          isFeatured: doc.ratingAverage >= 4.8,
        },
      },
      { upsert: true },
    );
  }

  // Seed a few slots for each approved doctor (next 3 days)
  const doctors = await DoctorModel.find({ verificationStatus: "APPROVED" }).lean();
  const today = new Date();
  const dates = [0, 1, 2].map((offset) => {
    const d = new Date(today);
    d.setDate(today.getDate() + offset);
    return d.toISOString().slice(0, 10);
  });

  for (const doctor of doctors) {
    for (const date of dates) {
      const templates = [
        { startTime: "09:00", endTime: "09:30", consultationMode: "ONLINE" as const },
        { startTime: "10:00", endTime: "10:30", consultationMode: "ONLINE" as const },
        { startTime: "11:00", endTime: "11:30", consultationMode: "IN_PERSON" as const },
        { startTime: "15:00", endTime: "15:30", consultationMode: "ONLINE" as const },
      ].filter((t) => doctor.consultationModes.includes(t.consultationMode));

      for (const t of templates) {
        await SlotModel.updateOne(
          { doctorId: doctor._id, date, startTime: t.startTime, endTime: t.endTime, consultationMode: t.consultationMode },
          {
            $setOnInsert: {
              doctorId: doctor._id,
              doctorUserId: doctor.userId,
              date,
              startTime: t.startTime,
              endTime: t.endTime,
              consultationMode: t.consultationMode,
              fee: doctor.consultationFee,
              isBooked: false,
              isActive: true,
            },
          },
          { upsert: true },
        );
      }
    }
  }

  // Sample reviews (demo) - only if none exist
  const reviewCount = await ReviewModel.countDocuments();
  if (reviewCount === 0) {
    const sampleDoctors = doctors.slice(0, 4);
    for (const doctor of sampleDoctors) {
      await ReviewModel.create({
        doctorId: doctor._id,
        patientId: "seed-patient",
        patientName: "Verified Patient",
        appointmentId: new mongoose.Types.ObjectId(),
        rating: 5,
        comment: `Very professional consultation with ${doctor.name}. Clear guidance and friendly care.`,
      });
    }
  }

  console.log("Seed completed.");
  console.log(`Departments: ${await DepartmentModel.countDocuments()}`);
  console.log(`Doctors: ${await DoctorModel.countDocuments()}`);
  console.log(`Slots: ${await SlotModel.countDocuments()}`);
  await disconnectDatabase();
}

run().catch(async (error) => {
  console.error("Seed failed:", error);
  await disconnectDatabase();
  process.exit(1);
});
