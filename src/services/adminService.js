import { User } from '../models/User.js';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';

/**
 * Returns non-sensitive user profiles with notebook and source counts for admins.
 * Never returns passwords or OTP fields.
 */
export async function listUsersWithStats() {
  const [users, notebookCounts, sourceCounts] = await Promise.all([
    User.find({})
      .sort({ createdAt: -1 })
      .select('name email isVerified role createdAt lastLoginAt')
      .lean(),
    Notebook.aggregate([{ $group: { _id: '$userId', count: { $sum: 1 } } }]),
    Source.aggregate([{ $group: { _id: '$userId', count: { $sum: 1 } } }]),
  ]);

  const nbMap = new Map(notebookCounts.map((item) => [item._id.toString(), item.count]));
  const srcMap = new Map(sourceCounts.map((item) => [item._id.toString(), item.count]));

  return users.map((u) => {
    const id = u._id.toString();
    return {
      _id: id,
      name: u.name,
      email: u.email,
      isVerified: Boolean(u.isVerified),
      role: u.role,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
      notebookCount: nbMap.get(id) || 0,
      sourceCount: srcMap.get(id) || 0,
    };
  });
}
