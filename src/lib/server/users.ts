import type { UserRecord } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import { isRole, type AdminUser, type Role } from '../users/types';
import { HttpError } from './booking/service';
import { adminAuth, adminDb } from './firebase';

const claimRole = (u: UserRecord): Role | null => (isRole(u.customClaims?.role) ? u.customClaims.role : null);

/** Todas as contas do Firebase Auth, completadas com o perfil. O papel e sempre o do claim. */
export async function listUsers(): Promise<AdminUser[]> {
	const accounts: UserRecord[] = [];
	let pageToken: string | undefined;
	do {
		const page = await adminAuth().listUsers(1000, pageToken);
		accounts.push(...page.users);
		pageToken = page.pageToken;
	} while (pageToken);

	const snaps = await adminDb().collection('profiles').get();
	const profiles = new Map(snaps.docs.map((d) => [d.id, d]));

	return accounts
		.map((u) => {
			const p = profiles.get(u.uid);
			return {
				uid: u.uid,
				name: (p?.get('name') as string | undefined) || u.displayName || 'Sem nome',
				email: u.email ?? null,
				phone: (p?.get('phone') as string | null | undefined) || u.phoneNumber || null,
				role: claimRole(u),
				createdAt: u.metadata.creationTime ? new Date(u.metadata.creationTime).toISOString() : null
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** Troca o papel de outra conta e registra em adminAudit. Nenhuma mudanca fica sem registro. */
export async function changeRole(actorUid: string, targetUid: string, role: Role) {
	if (targetUid === actorUid) throw new HttpError(400, 'Não é permitido alterar o próprio papel de administrador.');

	const auth = adminAuth();
	const target = await auth.getUser(targetUid).catch((e: { code?: string }) => {
		if (e.code === 'auth/user-not-found' || e.code === 'auth/invalid-uid') return null;
		throw e;
	});
	if (!target) throw new HttpError(404, 'Usuário não encontrado.');

	const from = claimRole(target);
	if (from === role) return { uid: targetUid, role, changed: false, tokensRevoked: false };

	const db = adminDb();
	// O registro vem antes do claim: se ele falhar, o papel nao muda.
	const audit = await db.collection('adminAudit').add({
		action: 'role_change',
		actorUid,
		targetUid,
		fromRole: from,
		toRole: role,
		createdAt: FieldValue.serverTimestamp()
	});
	try {
		await auth.setCustomUserClaims(targetUid, { ...target.customClaims, role });
	} catch (e) {
		await audit.delete();
		throw e;
	}

	// Espelho no perfil; o nome so e preenchido se ainda nao existir.
	const ref = db.collection('profiles').doc(targetUid);
	const profile = await ref.get();
	const fallbackName = target.displayName || target.email?.split('@')[0] || 'Usuário';
	await ref.set({ role, ...(profile.get('name') ? {} : { name: fallbackName }) }, { merge: true });

	// Revoga os refresh tokens para o app ter de obter o claim novo.
	const tokensRevoked = await auth.revokeRefreshTokens(targetUid).then(
		() => true,
		(e: unknown) => {
			console.error('revokeRefreshTokens failed:', e instanceof Error ? e.message.slice(0, 300) : 'unknown');
			return false;
		}
	);
	return { uid: targetUid, role, changed: true, tokensRevoked };
}
