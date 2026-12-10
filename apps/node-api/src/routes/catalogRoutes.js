import express from 'express';
import { systemPrisma as prisma } from '../config/prisma.js';

// Public, read-only lists used by the registration and intake screens.
const router = express.Router();

router.get('/hospitals', async (req, res, next) => {
  try {
    const hospitals = await prisma.hospital.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        city: true,
        departments: {
          where: { department: { deletedAt: null } },
          select: { department: { select: { id: true, name: true } } },
        },
      },
    });
    res.json({
      success: true,
      data: {
        hospitals: hospitals.map((h) => ({ ...h, departments: h.departments.map((d) => d.department) })),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/departments', async (req, res, next) => {
  try {
    const departments = await prisma.department.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, description: true },
    });
    res.json({ success: true, data: { departments } });
  } catch (err) {
    next(err);
  }
});

export default router;
