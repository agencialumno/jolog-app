import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requireRole } from '../src/lib/server/auth';
import { isFakePayments } from '../src/lib/server/deps';
import { FakeInvoiceProvider } from '../src/lib/server/invoices/fake';
import { FakePaymentProvider } from '../src/lib/server/payments/fake';
import { GET, POST } from '../src/routes/api/test/payments/[id]/+server';

vi.mock('../src/lib/server/auth', () => ({ requireRole: vi.fn() }));
vi.mock('../src/lib/server/firebase', () => {
	const payment = { bookingId: 'booking_1', providerId: 'fake_1', method: 'pix', status: 'pending' };
	const booking = { customerId: 'owner', serviceType: 'cleaning', priceCents: 13000 };
	return {
		adminDb: () => ({
			collection: (name: string) => ({
				where: () => ({ limit: () => ({ get: async () => ({ empty: false, docs: [{ data: () => payment }] }) }) }),
				doc: () => ({ get: async () => ({ exists: name === 'bookings', data: () => booking }) })
			})
		})
	};
});

const link = { valueCents: 13000, reference: 'booking_1', description: 'Limpeza' };
const invoice = { async put() {}, async getStream() { return null; }, async delete() {} };
const call = (handler: typeof GET) =>
	handler({ request: new Request('http://x', { method: 'POST', body: '{"action":"paid"}' }), params: { id: 'fake_1' } } as never);
const login = (uid: string, role: 'cliente' | 'admin') => vi.mocked(requireRole).mockResolvedValue({ uid, role });

describe('Fake payments em produção (opt-in)', () => {
	beforeEach(() => {
		vi.stubEnv('VERCEL_ENV', 'production');
		vi.stubEnv('NODE_ENV', 'production');
		vi.stubEnv('PAYMENTS_MODE', '');
		vi.stubEnv('FAKE_PAYMENTS_ALLOW_PRODUCTION', '');
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		login('owner', 'cliente');
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	});

	it.each([
		['nenhuma env', '', ''],
		['só PAYMENTS_MODE', 'fake', ''],
		['só a flag', '', 'true']
	])('continua bloqueado: %s', async (_, mode, flag) => {
		vi.stubEnv('PAYMENTS_MODE', mode);
		vi.stubEnv('FAKE_PAYMENTS_ALLOW_PRODUCTION', flag);
		await expect(new FakePaymentProvider().createPaymentLink(link)).rejects.toThrow(/cannot be used in production/);
		await expect(new FakeInvoiceProvider(invoice).get('x')).rejects.toThrow(/cannot be used in production/);
		await expect(call(GET)).rejects.toMatchObject({ status: 404 });
		await expect(call(POST)).rejects.toMatchObject({ status: 404 });
	});

	describe('com as duas envs', () => {
		beforeEach(() => {
			vi.stubEnv('PAYMENTS_MODE', 'fake');
			vi.stubEnv('FAKE_PAYMENTS_ALLOW_PRODUCTION', 'true');
		});

		it('libera provider e nota fiscal, com aviso no log', async () => {
			expect(isFakePayments()).toBe(true);
			await expect(new FakePaymentProvider().createPaymentLink(link)).resolves.toHaveProperty('url');
			await expect(new FakeInvoiceProvider(invoice).get('x')).resolves.toHaveProperty('status', 'authorized');
			expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('FAKE PAYMENTS IN USE IN PRODUCTION'));
		});

		it.each([
			['owner', 'cliente'],
			['someone', 'admin']
		] as const)('responde para %s (%s)', async (uid, role) => {
			login(uid, role);
			const res = await call(GET);
			expect(await res.json()).toMatchObject({ providerId: 'fake_1', productionTestMode: true });
			expect(console.warn).toHaveBeenCalled();
		});

		it('barra usuário alheio', async () => {
			login('intruder', 'cliente');
			await expect(call(GET)).rejects.toMatchObject({ status: 403 });
			await expect(call(POST)).rejects.toMatchObject({ status: 403 });
		});

		it('mantém o webhook fake sem autenticação bloqueado', () => {
			expect(() => new FakePaymentProvider().parseWebhook(new Headers(), '{}')).toThrow(/cannot be used in production/);
		});
	});
});
