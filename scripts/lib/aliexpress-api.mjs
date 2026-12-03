/**
 * Cliente mínimo de la API oficial de afiliados de AliExpress (AliExpress Open Platform).
 *
 * Variables de entorno (en .env, que no va al repositorio):
 *   ALIEXPRESS_APP_KEY      App Key de tu app de afiliado (openservice.aliexpress.com)
 *   ALIEXPRESS_APP_SECRET   App Secret de esa app
 *   ALIEXPRESS_TRACKING_ID  Tracking ID de AliExpress Portals (opcional; da el enlace de afiliado)
 *
 * Firma: HMAC-SHA256 con el App Secret sobre los parámetros ordenados por nombre
 * (nombre+valor concatenados), en hexadecimal mayúsculas. Pasarela: api-sg.aliexpress.com/sync.
 */
import { createHmac } from "node:crypto";

const PASARELA = process.env.ALIEXPRESS_API_URL || "https://api-sg.aliexpress.com/sync";

export const apiAliExpressConfigurada = () => Boolean(process.env.ALIEXPRESS_APP_KEY && process.env.ALIEXPRESS_APP_SECRET);

export const trackingIdConfigurado = () => Boolean(process.env.ALIEXPRESS_TRACKING_ID?.trim());

/** Enlaces cortos de Portals o con parámetros de afiliado en la URL larga. */
export function esEnlaceAfiliadoAliExpress(url) {
	if (!url?.trim()) return false;
	try {
		const u = new URL(url.trim());
		if (/(^|\.)s\.click\.aliexpress\./i.test(u.hostname)) return true;
		return u.searchParams.has("aff_fcid") || u.searchParams.has("aff_fsk");
	} catch {
		return false;
	}
}

export function firmar(params, secreto) {
	const base = Object.keys(params)
		.filter((k) => params[k] != null && params[k] !== "")
		.sort()
		.map((k) => `${k}${params[k]}`)
		.join("");
	return createHmac("sha256", secreto).update(base, "utf8").digest("hex").toUpperCase();
}

/**
 * La pasarela limita la frecuencia de llamadas por app y, si se pasa, responde
 * `ApiCallLimit` («Api access frequency exceeds the limit. this ban will last N seconds»).
 * Con 1,5 s entre llamadas fallaba casi la mitad de los lotes, así que:
 *   - entre el inicio de una llamada y el de la siguiente hay al menos PAUSA_MS
 *     (ALIEXPRESS_PAUSA_MS, por defecto 2000 ms), sea cual sea la función que llame;
 *   - si aun así corta, se espera lo que dice el baneo (+1 s, y más en cada intento) y se repite.
 */
const PAUSA_MS = Math.max(0, Number(process.env.ALIEXPRESS_PAUSA_MS ?? 2000));
const REINTENTOS_LIMITE = 4;
let ultimaLlamada = 0;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Segundos de baneo si el error es de límite de frecuencia; undefined si es otro error. */
function baneo(error) {
	const texto = `${error?.code ?? ""} ${error?.msg ?? ""}`;
	if (!/ApiCallLimit|frequency exceeds the limit/i.test(texto)) return undefined;
	return Number(texto.match(/last (\d+) second/i)?.[1] ?? 1);
}

async function llamar(method, args) {
	for (let intento = 0; ; intento++) {
		const espera = ultimaLlamada + PAUSA_MS - Date.now();
		if (espera > 0) await esperar(espera);
		ultimaLlamada = Date.now();

		const params = {
			...args,
			method,
			app_key: process.env.ALIEXPRESS_APP_KEY,
			sign_method: "sha256",
			timestamp: String(Date.now()),
		};
		params.sign = firmar(params, process.env.ALIEXPRESS_APP_SECRET);
		const res = await fetch(PASARELA, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
			body: new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== "")),
		});
		const json = await res.json().catch(() => null);
		if (!json) throw new Error(`la API de AliExpress respondió HTTP ${res.status}`);
		if (json.error_response) {
			const segundos = baneo(json.error_response);
			if (segundos !== undefined && intento < REINTENTOS_LIMITE) {
				const ms = (segundos + 1 + intento) * 1000;
				console.log(`  … API de AliExpress: límite de frecuencia; reintento ${intento + 1}/${REINTENTOS_LIMITE} en ${ms / 1000} s`);
				await esperar(ms);
				continue;
			}
			throw new Error(`API de AliExpress: ${json.error_response.msg ?? json.error_response.code}`);
		}
		return json;
	}
}

/** Número de la API (llega como texto, p. ej. "12.34" o "30"); undefined si no es válido. */
function numero(valor) {
	if (valor == null || valor === "") return undefined;
	const n = Number(valor);
	return Number.isFinite(n) ? n : undefined;
}

/**
 * Datos de afiliado de varios productos (hasta 20 por llamada).
 * @param {string[]} ids productId de AliExpress
 * Los precios vienen en euros para envío a España: `precio` es el de venta (con descuento) y
 * `precioOriginal` el de antes del descuento (igual a `precio` si no hay descuento).
 * @returns {Promise<Map<string, {imagen?: string, precio?: number, precioOriginal?: number, descuento?: number, enlaceAfiliado?: string, titulo?: string}>>}
 */
export async function detallesAliExpress(ids) {
	const salida = new Map();
	for (let i = 0; i < ids.length; i += 20) {
		const lote = ids.slice(i, i + 20);
		const json = await llamar("aliexpress.affiliate.productdetail.get", {
			product_ids: lote.join(","),
			target_currency: "EUR",
			target_language: "ES",
			ship_to_country: "ES",
			tracking_id: process.env.ALIEXPRESS_TRACKING_ID,
		});
		const resultado = json.aliexpress_affiliate_productdetail_get_response?.resp_result;
		if (resultado && String(resultado.resp_code) !== "200") {
			throw new Error(`API de AliExpress: ${resultado.resp_msg ?? resultado.resp_code}`);
		}
		const productos = resultado?.result?.products?.product ?? resultado?.result?.products ?? [];
		for (const p of Array.isArray(productos) ? productos : [productos]) {
			if (!p?.product_id) continue;
			let imagen = p.product_main_image_url;
			if (imagen?.startsWith("//")) imagen = `https:${imagen}`;
			salida.set(String(p.product_id), {
				imagen,
				precio: numero(p.target_sale_price),
				precioOriginal: numero(p.target_original_price),
				descuento: numero(String(p.discount ?? "").replace("%", "")),
				enlaceAfiliado: p.promotion_link,
				titulo: p.product_title,
			});
		}
	}
	return salida;
}

/**
 * Busca productos del programa de afiliados por palabra clave (aliexpress.affiliate.product.query).
 * Solo devuelve productos que están en el programa, así que todos admiten enlace de afiliado.
 * @param {string} palabras  Texto de búsqueda, p. ej. "squishy gato"
 * @param {{pagina?: number, porPagina?: number, orden?: string}} [opciones]
 *   orden: LAST_VOLUME_DESC (más vendidos, por defecto), SALE_PRICE_ASC, SALE_PRICE_DESC…
 * @returns {Promise<{total: number, productos: Array<{id: string, titulo: string, imagen?: string, precio?: number,
 *   vendidos: number, valoracion?: number, enlaceAfiliado?: string, categoria?: string}>}>}
 */
export async function buscarAliExpress(palabras, { pagina = 1, porPagina = 50, orden = "LAST_VOLUME_DESC" } = {}) {
	const json = await llamar("aliexpress.affiliate.product.query", {
		keywords: palabras,
		page_no: String(pagina),
		page_size: String(Math.min(50, porPagina)),
		sort: orden,
		target_currency: "EUR",
		target_language: "ES",
		ship_to_country: "ES",
		tracking_id: process.env.ALIEXPRESS_TRACKING_ID,
	});
	const resultado = json.aliexpress_affiliate_product_query_response?.resp_result;
	// Sin resultados la API responde con un código distinto de 200 y sin productos: no es un error.
	if (resultado && String(resultado.resp_code) !== "200") {
		if (!resultado.result?.products) return { total: 0, productos: [] };
		throw new Error(`API de AliExpress: ${resultado.resp_msg ?? resultado.resp_code}`);
	}
	const lista = resultado?.result?.products?.product ?? resultado?.result?.products ?? [];
	const productos = [];
	for (const p of Array.isArray(lista) ? lista : [lista]) {
		if (!p?.product_id) continue;
		let imagen = p.product_main_image_url;
		if (imagen?.startsWith("//")) imagen = `https:${imagen}`;
		productos.push({
			id: String(p.product_id),
			titulo: String(p.product_title ?? "").trim(),
			imagen,
			precio: numero(p.target_sale_price),
			vendidos: numero(p.lastest_volume) ?? 0,
			valoracion: numero(String(p.evaluate_rate ?? "").replace("%", "")),
			enlaceAfiliado: p.promotion_link,
			categoria: p.second_level_category_name ?? p.first_level_category_name,
		});
	}
	return { total: numero(resultado?.result?.total_record_count) ?? productos.length, productos };
}
