// Idempotent demo data: departments, two hospitals and their links.
// Usage: npm run seed
import { systemPrisma as prisma, basePrisma } from '../src/config/prisma.js';

const DEPARTMENTS = [
  ['General Medicine', 'Primary care and internal medicine'],
  ['Cardiology', 'Heart and blood vessels'],
  ['Gastroenterology', 'Digestive system'],
  ['Pulmonology', 'Lungs and breathing'],
  ['Orthopedics', 'Bones, joints and muscles'],
  ['Pediatrics', 'Children'],
  ['Dermatology', 'Skin'],
  ['Neurology', 'Brain and nerves'],
  ['ENT', 'Ear, nose and throat'],
  ['Gynecology', "Women's health"],
];

const HOSPITALS = [
  { name: 'CuraCare City Hospital', address: '12 MG Road', city: 'Bengaluru' },
  { name: 'CuraCare Community Clinic', address: '4 Park Street', city: 'Kolkata' },
];

async function main() {
  const departments = [];
  for (const [name, description] of DEPARTMENTS) {
    departments.push(
      await prisma.department.upsert({ where: { name }, create: { name, description }, update: {} }),
    );
  }

  for (const data of HOSPITALS) {
    let hospital = await prisma.hospital.findFirst({ where: { name: data.name, deletedAt: null } });
    hospital ??= await prisma.hospital.create({ data });
    await prisma.hospitalDepartment.createMany({
      data: departments.map((d) => ({ hospitalId: hospital.id, departmentId: d.id })),
      skipDuplicates: true,
    });
  }

  console.log(`Seeded ${departments.length} departments and ${HOSPITALS.length} hospitals.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => basePrisma.$disconnect());
