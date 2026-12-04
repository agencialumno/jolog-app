import { json } from '@sveltejs/kit';
import { requireRole } from '../../../../lib/server/auth';
import { listUsers } from '../../../../lib/server/users';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request }) => {
	await requireRole(request, 'admin');
	return json(await listUsers());
};
