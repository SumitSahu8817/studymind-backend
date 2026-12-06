import * as adminService from '../services/adminService.js';

export async function listUsers(_req, res, next) {
  try {
    const users = await adminService.listUsersWithStats();
    res.status(200).json({ success: true, users });
  } catch (err) {
    next(err);
  }
}
