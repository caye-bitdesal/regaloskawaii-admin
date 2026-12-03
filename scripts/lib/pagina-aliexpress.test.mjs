import assert from "node:assert/strict";
import { test } from "node:test";

process.env.ALIEXPRESS_PAGINA_PAUSA_MS = "0";
const { clasificarPagina, comprobarPagina } = await import("./pagina-aliexpress.mjs");

const ID = "1005001234567890";
const URL_ITEM = `https://es.aliexpress.com/item/${ID}.html`;
const pagina = (status, html = "", url = URL_ITEM) => clasificarPagina({ status, url, html }, ID);

test("404 y 410 → no existe", () => {
	assert.equal(pagina(404), "no-existe");
	assert.equal(pagina(410), "no-existe");
});

test("bloqueos y errores del servidor → no se sabe", () => {
	for (const s of [403, 429, 500, 503]) assert.equal(pagina(s), "desconocido", `HTTP ${s}`);
});

test("redirección a una página de error de AliExpress → no existe", () => {
	assert.equal(pagina(200, "<title>AliExpress</title>", "https://es.aliexpress.com/p/error/index.html"), "no-existe");
	assert.equal(pagina(200, "", "https://www.aliexpress.com/item/notfound.html"), "no-existe");
});

test("título de «ya no está disponible» (ES y EN) → no existe", () => {
	assert.equal(pagina(200, "<title>Lo sentimos, este artículo ya no está disponible</title>"), "no-existe");
	assert.equal(pagina(200, "<title>Sorry, this item is no longer available!</title>"), "no-existe");
	assert.equal(pagina(200, "<title>Página no encontrada - AliExpress</title>"), "no-existe");
});

test("ese texto fuera del título (traducciones de la página) no cuenta", () => {
	assert.equal(pagina(200, `<title>Squishy de gato - AliExpress</title><script>{"x":"this item is no longer available"}</script>`), "existe");
});

test("página antibots (captcha / punish) → no se sabe, aunque diga «no disponible»", () => {
	assert.equal(pagina(200, `<script>window.location.href="https://es.aliexpress.com//_____tmd_____/punish?x5secdata=abc"</script>`), "desconocido");
	assert.equal(pagina(200, `<title>no longer available</title><script>var rgv587_flag="sm";</script>`), "desconocido");
	assert.equal(pagina(200, "<title>Captcha Interception</title>", "https://es.aliexpress.com/_____tmd_____/punish?x5step=1"), "desconocido");
});

test("página normal del producto → existe", () => {
	assert.equal(pagina(200, `<html><title>Squishy de gato kawaii - AliExpress 26</title><meta property="og:title" content="Squishy"></html>`), "existe");
});

test("una ficha normal que carga el script antibots (baxia) sigue contando como existente", () => {
	assert.equal(pagina(200, `<title>Squishy de gato - AliExpress</title><script src="//g.alicdn.com/sd/baxia/2.5.0/baxiaCommon.js"></script><div id="captcha-container"></div>`), "existe");
});

test("redirección a error aunque cargue el script antibots → no existe", () => {
	assert.equal(pagina(200, `<title>AliExpress</title><script src="//g.alicdn.com/sd/baxia/baxiaCommon.js"></script>`, "https://es.aliexpress.com/p/error/index.html"), "no-existe");
});

test("200 sin título reconocible → no se sabe", () => {
	assert.equal(pagina(200, "<html><body></body></html>"), "desconocido");
});

test("fallo de red → no se sabe", async () => {
	globalThis.fetch = async () => {
		throw new Error("ECONNRESET");
	};
	assert.equal(await comprobarPagina(ID), "desconocido");
});

test("comprobarPagina pide la URL del producto y clasifica la respuesta", async () => {
	let pedida;
	globalThis.fetch = async (url) => {
		pedida = String(url);
		return { status: 404, url: String(url), text: async () => "" };
	};
	assert.equal(await comprobarPagina(ID), "no-existe");
	assert.equal(pedida, URL_ITEM);
});

test("un «404» dentro de un número de la URL no es una página de error", () => {
	assert.notEqual(pagina(200, "<title>Squishy - AliExpress</title>", "https://es.aliexpress.com/item/1005004049876543.html"), "no-existe");
	assert.notEqual(pagina(200, "<title>Tienda - AliExpress</title>", "https://es.aliexpress.com/store/1104040/pages/all-items.html"), "no-existe");
	assert.equal(pagina(200, "<title>AliExpress</title>", "https://es.aliexpress.com/404.html"), "no-existe");
});
