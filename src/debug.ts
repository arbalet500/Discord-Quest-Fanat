/**
 * Отладочные логи HTTP и шлюза.
 * DEBUG=1 включает подробный лог каждого запроса к Discord (метод, маршрут, статус, время,
 * заголовки лимитов, тело ошибки) и событий шлюза (WebSocket).
 *
 * Детектор пересечения включён ВСЕГДА (не только при DEBUG=1), потому что это и есть
 * главная проверка твоей гипотезы: один токен используется одновременно с двух разных IP
 * (обычный IP GitHub Actions и IP прокси ur.io другой страны). Discord может расценить
 * это как компрометацию сессии и завершить её — именно это выглядит как "выкидывает из
 * активной сессии в приложении".
 */

export const DEBUG = /^(1|true|yes|on)$/i.test(process.env.DEBUG ?? '');

interface ActiveReq {
	id: number;
	label: string;
	method: string;
	route: string;
	start: number;
}

const active = new Map<number, ActiveReq>();
let nextId = 1;

/** "main" (основной IP) vs "proxy" (ur.io) — пересечение ищем только МЕЖДУ этими группами. */
function familyOf(label: string): 'main' | 'proxy' {
	return label.startsWith('proxy') ? 'proxy' : 'main';
}

export function trackRequestStart(label: string, method: string, route: string): number {
	const id = nextId++;
	for (const other of active.values()) {
		if (familyOf(other.label) !== familyOf(label)) {
			const ago = Date.now() - other.start;
			console.warn(
				`\n🚨 [Пересечение IP] Прямо сейчас одновременно идут запросы к Discord с РАЗНЫХ адресов:\n` +
					`   [${other.label}] ${other.method} ${other.route} — начат ${ago} мс назад, ещё не завершён\n` +
					`   [${label}] ${method} ${route} — начинается сейчас\n` +
					`   Один и тот же токен используется одновременно с основного IP и через прокси.\n` +
					`   Discord может посчитать это компрометацией сессии и разлогинить аккаунт.\n`,
			);
		}
	}
	active.set(id, { id, label, method, route, start: Date.now() });
	return id;
}

export function trackRequestEnd(id: number) {
	active.delete(id);
}

export function dlog(...args: unknown[]) {
	if (DEBUG) console.log('[debug]', ...args);
}

/** Коротко вытаскивает заголовки лимитов Discord, если они есть. */
export function rateLimitHeaders(headers: { get(name: string): string | null } | undefined): string {
	if (!headers) return '';
	const pick = (name: string) => headers.get(name);
	const parts = [
		['remaining', pick('x-ratelimit-remaining')],
		['limit', pick('x-ratelimit-limit')],
		['reset-after', pick('x-ratelimit-reset-after')],
		['retry-after', pick('retry-after')],
		['bucket', pick('x-ratelimit-bucket')],
		['scope', pick('x-ratelimit-scope')],
	].filter(([, v]) => v != null);
	return parts.length ? `{ ${parts.map(([k, v]) => `${k}: ${v}`).join(', ')} }` : '';
}

/** Читает тело ответа для лога, не ломая основной поток чтения ResponseLike. */
export async function peekBody(res: any): Promise<string> {
	try {
		if (typeof res?.clone === 'function') return (await res.clone().text()).slice(0, 500);
	} catch {
		/* тело уже не клонируется — пропускаем */
	}
	return '';
}
