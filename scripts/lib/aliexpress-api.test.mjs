// node --test scripts/lib/
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.ALIEXPRESS_APP_KEY = "k";
process.env.ALIEXPRESS_APP_SECRET = "s";
process.env.ALIEXPRESS_TRACKING_ID = "t";
process.env.ALIEXPRESS_PAUSA_MS = "0"; // los tests no esperan entre llamadas

const { detallesAliExpress } = await import("./aliexpress-api.mjs");

// Respuesta literal de la pasarela cuando se pasa del límite (registro del 3-12-2026).
const LIMITE = {
	error_response: {
		code: "ApiCallLimit",
		msg: "Api access frequency exceeds the limit. this ban will last 1 seconds",
		type: "ISP",
	},
};
const OK = {
	aliexpress_affiliate_productdetail_get_response: {
		resp_result: {
			resp_code: 200,
			result: { products: { product: [{ product_id: 111, target_sale_price: "3.99", target_original_price: "5.99" }] } },
		},
	},
};

function simularFetch(respuestas) {
	const llamadas = [];
	globalThis.fetch = async (url, opciones) => {
		llamadas.push(Date.now());
		const json = respuestas.shift();
		return { status: 200, json: async () => json };
	};
	return llamadas;
}

test("si AliExpress corta por frecuencia, espera lo que dice el baneo y repite", async () => {
	const llamadas = simularFetch([LIMITE, LIMITE, OK]);
	const r = await detallesAliExpress(["111"]);
	assert.equal(r.get("111")?.precio, 3.99);
	assert.equal(llamadas.length, 3);
	// «this ban will last 1 seconds» → al menos 1 s entre una llamada y la siguiente
	assert.ok(llamadas[1] - llamadas[0] >= 1000, `solo esperó ${llamadas[1] - llamadas[0]} ms`);
});

test("si el límite no se pasa tras varios intentos, lanza el error", async () => {
	simularFetch(Array(10).fill(LIMITE));
	await assert.rejects(detallesAliExpress(["111"]), /frequency exceeds the limit/);
});

test("otros errores de la API no se repiten", async () => {
	const llamadas = simularFetch([{ error_response: { code: "InvalidSignature", msg: "Invalid signature" } }, OK]);
	await assert.rejects(detallesAliExpress(["111"]), /Invalid signature/);
	assert.equal(llamadas.length, 1);
});
