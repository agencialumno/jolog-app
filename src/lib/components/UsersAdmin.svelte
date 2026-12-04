<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, getAuthUser } from '../api';
	import { ROLES, roleLabels, type AdminUser, type Role } from '../users/types';

	let { onloaded }: { onloaded?: (users: AdminUser[]) => void } = $props();

	let users = $state<AdminUser[]>([]);
	let loading = $state(true);
	let loadError = $state('');
	let myUid = $state('');
	let search = $state('');
	let filter = $state<Role | 'all'>('all');
	let success = $state('');

	let selected = $state<AdminUser | null>(null);
	let choice = $state<Role | null>(null);
	let confirming = $state(false);
	let saving = $state(false);
	let saveError = $state('');
	let sheet = $state<HTMLDialogElement>();

	const fold = (s: string) =>
		s
			.normalize('NFD')
			.replace(/\p{Diacritic}/gu, '')
			.toLowerCase();
	const filtered = $derived.by(() => {
		const q = fold(search.trim());
		return users.filter(
			(u) => (filter === 'all' || u.role === filter) && (!q || fold(`${u.name} ${u.email ?? ''}`).includes(q))
		);
	});

	const label = (r: Role | null) => (r ? roleLabels[r] : 'Sem papel');
	const date = (iso: string | null) =>
		iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '-';

	function message(err: unknown, fallback: string) {
		if (!(err instanceof ApiError)) return fallback;
		try {
			return (JSON.parse(err.message) as { message?: string }).message || fallback;
		} catch {
			return fallback;
		}
	}

	async function load() {
		loading = true;
		loadError = '';
		try {
			myUid = (await getAuthUser())?.uid ?? '';
			users = await api<AdminUser[]>('/api/admin/users');
			onloaded?.(users);
		} catch (err) {
			loadError = message(err, 'Não foi possível carregar os usuários.');
		} finally {
			loading = false;
		}
	}

	function open(u: AdminUser) {
		selected = u;
		choice = u.role;
		confirming = false;
		saveError = '';
		success = '';
		sheet?.showModal();
	}

	async function save() {
		if (!selected || !choice || saving) return;
		saving = true;
		saveError = '';
		const { uid, name } = selected;
		const role = choice;
		try {
			const res = await api<{ tokensRevoked: boolean }>(`/api/admin/users/${encodeURIComponent(uid)}/role`, {
				method: 'POST',
				body: JSON.stringify({ role })
			});
			sheet?.close();
			success = res.tokensRevoked
				? `${name} agora é ${roleLabels[role]}. As sessões foram revogadas: a pessoa precisa reabrir o app (e entrar de novo, se for pedido) para o novo papel valer.`
				: `${name} agora é ${roleLabels[role]}. Peça para a pessoa sair e entrar de novo no app para o novo papel valer.`;
			await load();
		} catch (err) {
			saveError = message(err, 'Falha ao alterar o papel.');
		} finally {
			saving = false;
		}
	}

	onMount(load);
</script>

<div class="users">
	<h2>Usuários</h2>

	{#if success}<p class="alert ok" role="status">{success}</p>{/if}

	<input
		type="search"
		placeholder="Buscar por nome ou e-mail"
		aria-label="Buscar por nome ou e-mail"
		bind:value={search}
	/>

	<div class="filters" role="group" aria-label="Filtrar por papel">
		{#each ['all', ...ROLES] as const as r (r)}
			<button type="button" class="chip" aria-pressed={filter === r} onclick={() => (filter = r)}>
				{r === 'all' ? 'Todos' : roleLabels[r]}
			</button>
		{/each}
	</div>

	{#if loading}
		<p class="state" role="status">Carregando usuários…</p>
	{:else if loadError}
		<div class="alert bad" role="alert">
			<p>{loadError}</p>
			<button type="button" class="secondary" onclick={load}>Tentar novamente</button>
		</div>
	{:else if filtered.length === 0}
		<p class="state">{users.length === 0 ? 'Nenhum usuário cadastrado.' : 'Nenhum usuário corresponde à busca.'}</p>
	{:else}
		<ul>
			{#each filtered as u (u.uid)}
				<li>
					<button type="button" class="row" onclick={() => open(u)}>
						<span class="who">
							<strong>{u.name}{u.uid === myUid ? ' (você)' : ''}</strong>
							<small>{u.email ?? 'Sem e-mail'}</small>
						</span>
						<span class="role {u.role ?? 'none'}">{label(u.role)}</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<dialog bind:this={sheet} onclose={() => (selected = null)} aria-labelledby="user-sheet-title">
	{#if selected}
		<div class="sheet">
			<div class="sheet-head">
				<h3 id="user-sheet-title">{selected.name}</h3>
				<button type="button" class="secondary" disabled={saving} onclick={() => sheet?.close()}>Fechar</button>
			</div>

			<dl>
				<dt>E-mail</dt>
				<dd>{selected.email ?? '-'}</dd>
				<dt>Telefone</dt>
				<dd>{selected.phone ?? '-'}</dd>
				<dt>Papel atual</dt>
				<dd><span class="role {selected.role ?? 'none'}">{label(selected.role)}</span></dd>
				<dt>Criado em</dt>
				<dd>{date(selected.createdAt)}</dd>
				<dt>UID</dt>
				<dd>{selected.uid}</dd>
			</dl>

			{#if selected.uid === myUid}
				<p class="alert info">Esta é a sua conta. Você não pode alterar o próprio papel.</p>
			{:else if confirming && choice}
				<p class="confirm"><strong>{selected.name} passará a ser {roleLabels[choice]}.</strong></p>
				{#if choice === 'admin'}
					<p class="alert warn" role="alert">
						Atenção: um admin acessa este painel, vê os dados de todos os clientes e pode mudar o papel de outras
						pessoas.
					</p>
				{/if}
				{#if saveError}<p class="alert bad" role="alert">{saveError}</p>{/if}
				<div class="actions">
					<button type="button" class="secondary" disabled={saving} onclick={() => (confirming = false)}>Voltar</button>
					<button type="button" class="primary" disabled={saving} onclick={save}>
						{saving ? 'Salvando…' : 'Confirmar'}
					</button>
				</div>
			{:else}
				<fieldset>
					<legend>Novo papel</legend>
					{#each ROLES as r (r)}
						<label class="option">
							<input type="radio" name="role" value={r} bind:group={choice} />
							{roleLabels[r]}
						</label>
					{/each}
				</fieldset>
				<button
					type="button"
					class="primary"
					disabled={!choice || choice === selected.role}
					onclick={() => {
						saveError = '';
						confirming = true;
					}}
				>
					Salvar
				</button>
			{/if}
		</div>
	{/if}
</dialog>

<style>
	.users,
	.sheet {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		align-content: start;
	}
	h3 {
		font-size: 1.2rem;
		min-width: 0;
	}
	input[type='search'] {
		width: 100%;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	button {
		box-shadow: none;
		font-size: 0.9rem;
	}
	.chip,
	.secondary,
	.row {
		background: #fff;
		color: var(--color-text);
		border: 1.5px solid var(--color-border);
	}
	.chip {
		min-height: 44px;
		padding: 0 14px;
		border-radius: 999px;
	}
	.chip[aria-pressed='true'],
	.primary {
		background: var(--gradient-btn);
		color: #fff;
		border-color: transparent;
	}
	.secondary {
		min-height: 44px;
		flex-shrink: 0;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
	}
	.row {
		width: 100%;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 12px;
		text-align: left;
	}
	.who {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		min-width: 0;
	}
	.who small {
		color: var(--color-muted);
		font-weight: 400;
	}
	.role {
		flex-shrink: 0;
		padding: 2px 8px;
		border-radius: 4px;
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
	}
	.role.cliente {
		background: #e3f2fd;
		color: #0d5aa7;
	}
	.role.equipe {
		background: #e8f5e9;
		color: #1b5e20;
	}
	.role.admin {
		background: #fde8ee;
		color: var(--color-primary-dark);
	}
	.role.none {
		background: var(--color-surface);
		color: var(--color-muted);
	}
	.state {
		text-align: center;
		color: var(--color-muted);
		padding: 20px 0;
		margin: 0;
	}
	.alert {
		margin: 0;
		padding: 10px 14px;
		border-radius: var(--radius-sm);
		font-size: 0.88rem;
	}
	.alert p {
		margin: 0 0 8px;
	}
	.ok {
		background: #e8f5e9;
		color: #1b5e20;
	}
	.bad {
		background: #ffebee;
		color: #b71c1c;
	}
	.warn {
		background: #fff3e0;
		color: #8a3b00;
		border: 1.5px solid #ffb74d;
	}
	.info {
		background: var(--color-surface);
	}
	/* folha inferior no celular, janela centralizada no desktop */
	dialog {
		width: 100%;
		max-width: 100%;
		max-height: 90dvh;
		margin: auto 0 0;
		padding: 18px max(16px, env(safe-area-inset-right)) calc(env(safe-area-inset-bottom) + 18px)
			max(16px, env(safe-area-inset-left));
		border: 0;
		border-radius: var(--radius-lg) var(--radius-lg) 0 0;
		color: var(--color-text);
		overflow-y: auto;
	}
	dialog::backdrop {
		background: rgba(0, 0, 0, 0.5);
	}
	@media (min-width: 769px) {
		dialog {
			max-width: 460px;
			margin: auto;
			border-radius: var(--radius-lg);
		}
	}
	.sheet-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
	}
	dl {
		display: grid;
		grid-template-columns: fit-content(40%) minmax(0, 1fr);
		gap: 8px 14px;
		margin: 0;
		font-size: 0.9rem;
	}
	dt {
		color: var(--color-muted);
	}
	dd {
		margin: 0;
		font-weight: 600;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
	}
	legend {
		font-weight: 700;
		margin-bottom: 8px;
	}
	.option {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 48px;
		padding: 0 12px;
		border: 1.5px solid var(--color-border);
		border-radius: var(--radius);
		cursor: pointer;
	}
	.option input {
		width: 20px;
		height: 20px;
		min-height: 0;
		accent-color: var(--color-primary);
	}
	.confirm {
		margin: 0;
	}
	.actions {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}
</style>
