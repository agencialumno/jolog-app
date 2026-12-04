import { error, json } from '@sveltejs/kit';
import { requireRole } from '../../../../../../lib/server/auth';
import { guard, jsonBody } from '../../../../../../lib/server/http';
import { changeRole } from '../../../../../../lib/server/users';
import { isRole } from '../../../../../../lib/users/types';
import type { RequestHandler } from './$types';

/** Altera o papel (role) de um usuário, identificado somente pelo UID. */
export const POST: RequestHandler = async ({ request, params }) => {
	const admin = await requireRole(request, 'admin');
	const { role } = await jsonBody(request);
	if (!isRole(role)) throw error(400, 'Papel inválido. Deve ser cliente, equipe ou admin.');
	return json({ ok: true, ...(await guard(() => changeRole(admin.uid, params.uid, role))) });
};
