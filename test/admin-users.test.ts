import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adminDb } from '../src/lib/server/firebase';
import { GET } from '../src/routes/api/admin/users/+server';
import { POST } from '../src/routes/api/admin/users/[uid]/role/+server';

// Firestore real (emulador) e requireRole real; so o Firebase Auth e simulado.
const auth = vi.hoisted(() => ({
	verifyIdToken: vi.fn(),
	listUsers: vi.fn(),
	getUser: vi.fn(),
	setCustomUserClaims: vi.fn(),
	revokeRefreshTokens: vi.fn()
}));
vi.mock('../src/lib/server/firebase', async (original) => ({
	...(await original<typeof import('../src/lib/server/firebase')>()),
	adminAuth: () => auth
}));

const account = (uid: string, role?: string) => ({
	uid,
	email: `${uid}@example.com`,
	customClaims: role ? { role } : undefined,
	metadata: { creationTime: 'Thu, 01 Oct 2026 12:00:00 GMT' }
});
const request = (token: string | null, body?: unknown) =>
	new Request('http://x', {
		method: body === undefined ? 'GET' : 'POST',
		headers: token ? { authorization: `Bearer ${token}` } : {},
		body: body === undefined ? undefined : JSON.stringify(body)
	});
const list = (token: string | null) => GET({ request: request(token) } as never);
const setRole = (uid: string, role: unknown, token = 'admin') =>
	POST({ request: request(token, { role }), params: { uid } } as never);
const audits = async () => (await adminDb().collection('adminAudit').get()).docs.map((d) => d.data());

beforeEach(async () => {
	vi.resetAllMocks();
	// o token de teste e o proprio papel
	auth.verifyIdToken.mockImplementation(async (t: string) => ({ uid: `${t}-uid`, role: t }));
	auth.getUser.mockImplementation(async (uid: string) => {
		if (uid === 'maria') return account('maria', 'cliente');
		throw Object.assign(new Error('not found'), { code: 'auth/user-not-found' });
	});
	auth.setCustomUserClaims.mockResolvedValue(undefined);
	auth.revokeRefreshTokens.mockResolvedValue(undefined);
	const db = adminDb();
	await db.recursiveDelete(db.collection('adminAudit'));
	await db.recursiveDelete(db.collection('profiles'));
	await db.collection('profiles').doc('maria').set({ name: 'Maria', phone: '11999990000', role: 'admin' });
});

describe('GET /api/admin/users', () => {
	it('exige admin', async () => {
		await expect(list(null)).rejects.toMatchObject({ status: 401 });
		await expect(list('cliente')).rejects.toMatchObject({ status: 403 });
		await expect(list('equipe')).rejects.toMatchObject({ status: 403 });
		expect(auth.listUsers).not.toHaveBeenCalled();
	});

	it('percorre as paginas, junta o perfil e o claim vence', async () => {
		auth.listUsers
			.mockResolvedValueOnce({ users: [account('maria', 'equipe')], pageToken: 'p2' })
			.mockResolvedValueOnce({ users: [account('semperfil')] });
		const users = await (await list('admin')).json();
		expect(auth.listUsers).toHaveBeenLastCalledWith(1000, 'p2');
		expect(users).toEqual([
			{
				uid: 'maria',
				name: 'Maria',
				email: 'maria@example.com',
				phone: '11999990000',
				role: 'equipe',
				createdAt: '2026-10-01T12:00:00.000Z'
			},
			expect.objectContaining({ uid: 'semperfil', name: 'Sem nome', role: null })
		]);
	});
});

describe('POST /api/admin/users/[uid]/role', () => {
	const untouched = async () => {
		expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
		expect(await audits()).toEqual([]);
	};

	it('exige admin', async () => {
		await expect(setRole('maria', 'admin', 'equipe')).rejects.toMatchObject({ status: 403 });
		await untouched();
	});

	it('nao permite alterar o proprio papel', async () => {
		await expect(setRole('admin-uid', 'cliente')).rejects.toMatchObject({ status: 400 });
		await untouched();
	});

	it.each(['root', '', null, 1])('rejeita papel invalido: %s', async (role) => {
		await expect(setRole('maria', role)).rejects.toMatchObject({ status: 400 });
		await untouched();
	});

	it('nao resolve e-mail', async () => {
		await expect(setRole('maria@example.com', 'equipe')).rejects.toMatchObject({ status: 404 });
		await untouched();
	});

	it('muda o claim, grava auditoria, preserva o nome e revoga tokens', async () => {
		const res = await (await setRole('maria', 'equipe')).json();
		expect(res).toMatchObject({ changed: true, tokensRevoked: true });
		expect(auth.setCustomUserClaims).toHaveBeenCalledWith('maria', { role: 'equipe' });
		expect(auth.revokeRefreshTokens).toHaveBeenCalledWith('maria');
		expect(await audits()).toEqual([
			{
				action: 'role_change',
				actorUid: 'admin-uid',
				targetUid: 'maria',
				fromRole: 'cliente',
				toRole: 'equipe',
				createdAt: expect.anything()
			}
		]);
		const profile = await adminDb().collection('profiles').doc('maria').get();
		expect(profile.data()).toMatchObject({ name: 'Maria', role: 'equipe' });
	});

	it('papel igual nao grava nada', async () => {
		expect(await (await setRole('maria', 'cliente')).json()).toMatchObject({ changed: false });
		await untouched();
	});

	it('se o claim falhar, nao sobra auditoria', async () => {
		auth.setCustomUserClaims.mockRejectedValue(new Error('boom'));
		await expect(setRole('maria', 'equipe')).rejects.toThrow('boom');
		expect(await audits()).toEqual([]);
	});
});
