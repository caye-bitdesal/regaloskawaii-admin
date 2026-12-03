/**
 * ¿Sigue existiendo la página de un producto en AliExpress?
 *
 * Solo se da por desaparecida con una señal clara: HTTP 404/410, una redirección a una página
 * de error, o un <title> de «ya no está disponible» / «página no encontrada». El texto de fuera
 * del título no cuenta: la ficha se pinta en el navegador y el HTML lleva traducciones de todo.
 *
 * AliExpress suele responder a las IP de servidores (GitHub incluido) con su antibots (Baxia):
 * HTTP 200 con un script que lleva a «_____tmd_____/punish», con «x5secdata» o «rgv587_flag».
 * Eso, y cualquier otro bloqueo o error, es «desconocido» y no despublica nada.
 *
 * Variables de entorno opcionales:
 *   ALIEXPRESS_PAGINA_URL        prefijo de la URL (por defecto https://es.aliexpress.com/item/)
 *   ALIEXPRESS_PAGINA_PAUSA_MS   pausa mínima entre peticiones (por defecto 2000 ms)
 */

const PREFIJO = process.env.ALIEXPRESS_PAGINA_URL || "https://es.aliexpress.com/item/";
const PAUSA_MS = Math.max(0, Number(process.env.ALIEXPRESS_PAGINA_PAUSA_MS ?? 2000));
const TIEMPO_MAX_MS = 20_000;

/** Señales de la página de bloqueo. Las fichas normales también cargan el script de baxia, así
 * que en el HTML solo cuentan las marcas propias del bloqueo; «captcha» solo en URL o título. */
const ANTIBOTS = /_____tmd_____|\/punish\b|x5secdata|x5step|rgv587_flag/i;
const TITULO_ANTIBOTS = /captcha|interception|verify|verificaci/i;
/** Un tramo entero de la ruta (no un trozo de un número de producto o de tienda). */
const URL_ERROR = /(?:^|\/)(?:error|404|not-?found|unavailable)(?:[/.]|$)/i;
const TITULO_NO_EXISTE =
	/ya no est[aá] disponible|no est[aá] disponible|p[aá]gina no encontrada|no longer available|page not found|item not found|no se ha encontrado/i;

/** @returns {"existe" | "no-existe" | "desconocido"} */
export function clasificarPagina({ status, url, html }, id) {
	if (status === 404 || status === 410) return "no-existe";
	if (!(status >= 200 && status < 300)) return "desconocido";
	const texto = String(html ?? "");
	const final = String(url ?? "");
	const titulo = texto.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? "";
	if (ANTIBOTS.test(final) || ANTIBOTS.test(texto) || TITULO_ANTIBOTS.test(titulo)) return "desconocido";
	let ruta = final;
	try {
		ruta = new URL(final).pathname;
	} catch {}
	const esFicha = ruta.includes(`/item/${id}`);
	if (!esFicha && URL_ERROR.test(ruta)) return "no-existe";
	if (TITULO_NO_EXISTE.test(titulo)) return "no-existe";
	if (esFicha && titulo) return "existe";
	return "desconocido";
}

let ultima = 0;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pide la página del producto y la clasifica. Nunca lanza: si algo falla, «desconocido». */
export async function comprobarPagina(id) {
	const espera = ultima + PAUSA_MS - Date.now();
	if (espera > 0) await esperar(espera);
	ultima = Date.now();
	const url = `${PREFIJO}${id}.html`;
	try {
		const res = await fetch(url, {
			redirect: "follow",
			signal: AbortSignal.timeout(TIEMPO_MAX_MS),
			headers: {
				"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
				"Accept-Language": "es-ES,es;q=0.9",
			},
		});
		const html = res.status >= 200 && res.status < 300 ? await res.text() : "";
		return clasificarPagina({ status: res.status, url: res.url || url, html }, id);
	} catch {
		return "desconocido";
	}
}
