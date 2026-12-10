import { systemPrisma as prisma } from '../config/prisma.js';

// Sessions that count towards a doctor's current workload.
export const ACTIVE_STATUSES = ['PENDING', 'COMPLETED', 'ESCALATED'];

const activeDoctorWhere = {
  isActive: true,
  deletedAt: null,
  user: { isActive: true, deletedAt: null },
};

class AssignmentService {
  /**
   * Returns active doctors matching the filters, least loaded first.
   */
  async findDoctors({ hospitalId, departmentId, excludeDoctorId } = {}) {
    const where = { ...activeDoctorWhere };
    if (hospitalId) where.hospitals = { some: { hospitalId } };
    if (departmentId) where.departments = { some: { departmentId } };
    if (excludeDoctorId) where.id = { not: excludeDoctorId };

    const doctors = await prisma.doctorProfile.findMany({
      where,
      select: {
        id: true,
        doctorId: true,
        fullName: true,
        specialization: true,
        _count: { select: { sessions: { where: { status: { in: ACTIVE_STATUSES }, deletedAt: null } } } },
      },
    });

    return doctors
      .map(({ _count, ...d }) => ({ ...d, load: _count.sessions }))
      .sort((a, b) => a.load - b.load);
  }

  /**
   * Infers a department from the AI's suggested specialty, e.g.
   * "Gastroenterology" -> department named "Gastroenterology".
   */
  async departmentFromSpecialty(specialty, hospitalId) {
    if (!specialty) return null;
    const where = { deletedAt: null, name: { contains: specialty.trim(), mode: 'insensitive' } };
    if (hospitalId) where.hospitals = { some: { hospitalId } };
    const dept = await prisma.department.findFirst({ where, select: { id: true } });
    return dept?.id ?? null;
  }

  /**
   * Assigns the least-loaded matching doctor to an unassigned session.
   * Returns the doctor profile ID, or null if nobody suitable is available
   * (the session then stays in the unassigned queue for doctors to claim).
   */
  async assignDoctorToSession(sessionId) {
    const session = await prisma.intakeSession.findUnique({
      where: { id: sessionId },
      select: { id: true, doctorId: true, hospitalId: true, departmentId: true, structuredAiData: true },
    });
    if (!session) return null;
    if (session.doctorId) return session.doctorId;

    let departmentId = session.departmentId;
    if (!departmentId) {
      departmentId = await this.departmentFromSpecialty(
        session.structuredAiData?.suggested_specialty,
        session.hospitalId,
      );
    }

    let candidates = await this.findDoctors({ hospitalId: session.hospitalId, departmentId });
    // No specialist available: fall back to any doctor at the same hospital.
    if (!candidates.length && session.hospitalId && departmentId) {
      candidates = await this.findDoctors({ hospitalId: session.hospitalId });
    }
    if (!candidates.length || (!session.hospitalId && !departmentId)) {
      return null;
    }

    const doctor = candidates[0];
    // Only assign if still unassigned (another request may have won the race).
    const { count } = await prisma.intakeSession.updateMany({
      where: { id: sessionId, doctorId: null },
      data: { doctorId: doctor.id, departmentId: departmentId ?? undefined },
    });
    if (!count) {
      const current = await prisma.intakeSession.findUnique({ where: { id: sessionId }, select: { doctorId: true } });
      return current?.doctorId ?? null;
    }

    console.log(`[Assignment] Session ${sessionId} -> doctor ${doctor.doctorId} (load ${doctor.load})`);
    return doctor.id;
  }

  /**
   * Moves an emergency session to another doctor at the same hospital (or in
   * the same department when the session has no hospital).
   * Returns the new doctor profile ID or null.
   */
  async reassignEmergencySession(sessionId, excludeDoctorId) {
    const session = await prisma.intakeSession.findUnique({
      where: { id: sessionId },
      select: { hospitalId: true, departmentId: true },
    });
    if (!session || (!session.hospitalId && !session.departmentId)) return null;

    const candidates = await this.findDoctors({
      hospitalId: session.hospitalId,
      departmentId: session.hospitalId ? undefined : session.departmentId,
      excludeDoctorId,
    });
    if (!candidates.length) return null;

    const newDoctorId = candidates[0].id;
    await prisma.intakeSession.update({ where: { id: sessionId }, data: { doctorId: newDoctorId } });
    return newDoctorId;
  }
}

export const assignmentService = new AssignmentService();
