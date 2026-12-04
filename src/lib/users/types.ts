export type Role = 'cliente' | 'equipe' | 'admin';

/** Linha de GET /api/admin/users. */
export interface AdminUser {
	uid: string;
	name: string;
	email: string | null;
	phone: string | null;
	/** Papel do custom claim; null = conta que ainda nao foi inicializada. */
	role: Role | null;
	createdAt: string | null;
}

export const ROLES: readonly Role[] = ['cliente', 'equipe', 'admin'];
export const isRole = (v: unknown): v is Role => ROLES.includes(v as Role);
export const roleLabels: Record<Role, string> = { cliente: 'Cliente', equipe: 'Equipe', admin: 'Admin' };
