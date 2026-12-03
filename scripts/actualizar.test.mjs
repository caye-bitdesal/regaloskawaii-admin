// Ejecuta scripts/actualizar.mjs contra un servidor falso que hace de EmDash, de la API de
// afiliados de AliExpress y de las páginas de producto, y mira qué escribe.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "actualizar.mjs");
const ENLACE = "https://s.click.aliexpress.com/e/_abc";
const FOTO = { src: "https://cdn.ejemplo/foto.jpg", id: "m1" };

/** Producto de EmDash + lo que devuelven la API y su página. */
function producto(id, titulo, { creado = "2026-10-01T00:00:00Z", foto = true, status = "published", notas, pagina = 200, enApi = true, fotoApi = true } = {}) {
	const ext = `100500${id.padStart(10, "0")}`;
	return {
		item: {
			id,
			status,
			createdAt: creado,
			data: {
				title: titulo,
				id_externo: ext,
				precio_ref: 5,
				historial_precios: [["2026-11-01", 5]],
				precio_actualizado: new Date().toISOString(),
				enlace_afiliado: ENLACE,
				...(foto ? { imagen: FOTO } : {}),
				priority: foto ? 1 : 0,
				...(notas ? { notas } : {}),
			},
		},
		api: enApi ? { product_id: ext, target_sale_price: "5", promotion_link: ENLACE, ...(fotoApi ? { product_main_image_url: "IMG" } : {}) } : null,
		pagina,
	};
}

async function ejecutar(catalogo, args = [], { mediaFalla = false } = {}) {
	const porExt = new Map(catalogo.map((p) => [p.item.data.id_externo, p]));
	const items = new Map(catalogo.map((p) => [p.item.id, structuredClone(p.item)]));
	const escrituras = [];
	const paginasPedidas = [];
	let base;
	const servidor = createServer(async (req, res) => {
		const url = new URL(req.url, base);
		const cuerpo = await new Promise((r) => {
			const trozos = [];
			req.on("data", (t) => trozos.push(t)).on("end", () => r(Buffer.concat(trozos)));
		});
		const json = (data) => {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ success: true, data }));
		};
		const ruta = url.pathname.replace("/_emdash/api", "");
		if (url.pathname === "/sync") {
			const ids = new URLSearchParams(cuerpo.toString()).get("product_ids").split(",");
			const product = ids.map((i) => porExt.get(i)?.api).filter(Boolean).map((p) => ({ ...p, product_main_image_url: p.product_main_image_url && `${base}/img/foto.jpg` }));
			res.writeHead(200, { "content-type": "application/json" });
			return res.end(JSON.stringify({ aliexpress_affiliate_productdetail_get_response: { resp_result: { resp_code: 200, result: { products: { product } } } } }));
		}
		if (url.pathname.startsWith("/item/")) {
			const ext = url.pathname.match(/\/item\/(\d+)\.html/)[1];
			paginasPedidas.push(ext);
			const p = porExt.get(ext);
			if (p.pagina === "captcha") {
				res.writeHead(200, { "content-type": "text/html" });
				return res.end(`<script>window.location.href="/_____tmd_____/punish?x5secdata=1"</script>`);
			}
			res.writeHead(p.pagina, { "content-type": "text/html" });
			return res.end(p.pagina === 200 ? `<title>${p.item.data.title} - AliExpress</title>` : "");
		}
		if (url.pathname === "/img/foto.jpg") {
			res.writeHead(200, { "content-type": "image/jpeg" });
			return res.end(Buffer.from([0xff, 0xd8, 0xff]));
		}
		if (req.method !== "GET") escrituras.push(`${req.method} ${ruta}`);
		if (ruta.startsWith("/schema/")) return json({ item: { fields: [{ slug: "historial_precios" }] } });
		if (ruta === "/content/productos") return json({ items: [...items.values()], nextCursor: null });
		if (ruta === "/content/tiendas") return json({ items: [{ id: "t-ali", data: { title: "AliExpress", plantilla_url: "https://es.aliexpress.com/item/{id}.html" } }], nextCursor: null });
		if (ruta.endsWith("/references/productos_tienda/parents")) return json({ parents: [...items.values()].map((i) => ({ id: i.id })), nextCursor: null });
		if (ruta === "/media" && mediaFalla) {
			res.writeHead(400, { "content-type": "application/json" });
			return res.end(JSON.stringify({ success: false, error: { code: "BAD", message: "subida rota" } }));
		}
		if (ruta === "/media") return json({ item: { id: "m-nueva", url: "https://cdn.ejemplo/nueva.jpg" } });
		const m = ruta.match(/^\/content\/productos\/([^/]+)(?:\/(publish|unpublish))?$/);
		if (m) {
			const it = items.get(m[1]);
			if (req.method === "PUT") Object.assign(it.data, JSON.parse(cuerpo.toString()).data);
			if (m[2] === "publish") it.status = "published";
			if (m[2] === "unpublish") it.status = "draft";
			return json({ item: it });
		}
		res.writeHead(404).end();
	});
	await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
	base = `http://127.0.0.1:${servidor.address().port}`;
	const salida = await new Promise((r) => {
		const hijo = spawn(process.execPath, [SCRIPT, ...args], {
			env: {
				...process.env,
				EMDASH_URL: base,
				EMDASH_TOKEN: "x",
				EMDASH_PAUSA_MS: "0",
				ALIEXPRESS_API_URL: `${base}/sync`,
				ALIEXPRESS_APP_KEY: "k",
				ALIEXPRESS_APP_SECRET: "s",
				ALIEXPRESS_TRACKING_ID: "t",
				ALIEXPRESS_PAUSA_MS: "0",
				ALIEXPRESS_PAGINA_URL: `${base}/item/`,
				ALIEXPRESS_PAGINA_PAUSA_MS: "0",
			},
		});
		let texto = "";
		hijo.stdout.on("data", (t) => (texto += t));
		hijo.stderr.on("data", (t) => (texto += t));
		hijo.on("close", (codigo) => r({ texto, codigo }));
	});
	servidor.close();
	return { ...salida, items, escrituras, paginasPedidas };
}

const relleno = () => [producto("90", "Peluche Gengar"), producto("91", "Agenda semanal Kinbor"), producto("92", "Taza de cristal japonesa")];

test("se queda la alfombrilla más antigua y se despublica la «(otro modelo)»", async () => {
	const r = await ejecutar([
		producto("1", "Alfombrilla de ratón ergonómica con dibujos", { creado: "2026-10-01T00:00:00Z" }),
		producto("2", "Alfombrilla de ratón ergonómica con dibujos (otro modelo)", { creado: "2026-11-01T00:00:00Z" }),
		...relleno(),
	]);
	assert.equal(r.items.get("1").status, "published", r.texto);
	assert.equal(r.items.get("2").status, "draft", r.texto);
	assert.match(r.items.get("2").data.notas, /^\[duplicado de «Alfombrilla de ratón ergonómica con dibujos» \(1\) \d{4}-\d{2}-\d{2}\]/);
	assert.match(r.texto, /«Alfombrilla de ratón ergonómica con dibujos \(otro modelo\)» → copia de «Alfombrilla de ratón ergonómica con dibujos»/);
	assert.match(r.texto, /Duplicados: 1/);
});

test("si la página de la copia más antigua no existe, se queda la otra", async () => {
	const r = await ejecutar([
		producto("1", "Alfombrilla de ratón ergonómica con dibujos", { creado: "2026-10-01T00:00:00Z", pagina: 404 }),
		producto("2", "Alfombrilla de ratón ergonómica con dibujos (otro modelo)", { creado: "2026-11-01T00:00:00Z" }),
		...relleno(),
	]);
	assert.equal(r.items.get("1").status, "draft", r.texto);
	assert.match(r.items.get("1").data.notas, /\[despublicado por actualizar \d{4}-\d{2}-\d{2}: la página de AliExpress no existe\]/);
	assert.equal(r.items.get("2").status, "published", r.texto);
	assert.match(r.texto, /Página no existe: 1/);
});

test("una página antibots no despublica nada y se cuenta como sin comprobar", async () => {
	const r = await ejecutar([producto("1", "Squishy de gato", { pagina: "captcha" }), ...relleno()]);
	assert.equal(r.items.get("1").status, "published");
	assert.match(r.texto, /Páginas sin comprobar: 1/);
	assert.deepEqual(r.escrituras, []);
});

test("si faltan demasiadas páginas, no se despublica ninguna por eso", async () => {
	const r = await ejecutar([
		producto("1", "Peluche de foca", { pagina: 404 }),
		producto("2", "Lámpara de gato", { pagina: 404 }),
		producto("3", "Taza navideña", { pagina: 404 }),
		producto("4", "Agenda Kinbor"),
		producto("5", "Mochila de oso"),
	]);
	for (const id of ["1", "2", "3"]) assert.equal(r.items.get(id).status, "published");
	assert.match(r.texto, /no se despublica ninguno por la página/);
});

test("sin foto y sin foto en la API → despublicado", async () => {
	const r = await ejecutar([producto("1", "Squishy de pato", { foto: false, fotoApi: false }), ...relleno()]);
	assert.equal(r.items.get("1").status, "draft", r.texto);
	assert.match(r.items.get("1").data.notas, /\[despublicado por actualizar \d{4}-\d{2}-\d{2}: sin foto\]/);
	assert.match(r.texto, /Sin foto: 1/);
});

test("despublicado por no tener foto: vuelve cuando la API trae foto", async () => {
	const r = await ejecutar([
		producto("1", "Squishy de pato", { foto: false, status: "draft", notas: "algo\n[despublicado por actualizar 2026-12-01: sin foto]" }),
		...relleno(),
	]);
	assert.equal(r.items.get("1").status, "published", r.texto);
	assert.equal(r.items.get("1").data.notas, "algo");
	assert.equal(r.items.get("1").data.imagen.id, "m-nueva");
});

test("despublicado por no tener foto y sigue sin foto: no se toca", async () => {
	const r = await ejecutar([
		producto("1", "Squishy de pato", { foto: false, fotoApi: false, status: "draft", notas: "[despublicado por actualizar 2026-12-01: sin foto]" }),
		...relleno(),
	]);
	assert.equal(r.items.get("1").status, "draft");
	assert.deepEqual(r.escrituras.filter((e) => e.includes("/productos/1")), []);
});

test("--dry-run no escribe nada", async () => {
	const r = await ejecutar(
		[
			producto("1", "Alfombrilla de ratón ergonómica con dibujos"),
			producto("2", "Alfombrilla de ratón ergonómica con dibujos (otro modelo)", { creado: "2026-11-01T00:00:00Z" }),
			producto("3", "Squishy de pato", { foto: false, fotoApi: false }),
			...relleno(),
		],
		["--dry-run"],
	);
	assert.deepEqual(r.escrituras, []);
	assert.match(r.texto, /Duplicados: 1/);
});

test("--sin-paginas no pide ninguna página", async () => {
	const r = await ejecutar([producto("1", "Squishy de gato", { pagina: 404 }), ...relleno()], ["--sin-paginas"]);
	assert.deepEqual(r.paginasPedidas, []);
	assert.equal(r.items.get("1").status, "published");
});

const PAGINA_FUERA = "[despublicado por actualizar 2026-12-01: la página de AliExpress no existe]";

test("despublicado por página: con captcha no se republica ni se toca", async () => {
	const r = await ejecutar([producto("1", "Squishy de gato", { status: "draft", notas: PAGINA_FUERA, pagina: "captcha" }), ...relleno()]);
	assert.equal(r.items.get("1").status, "draft", r.texto);
	assert.equal(r.items.get("1").data.notas, PAGINA_FUERA);
	assert.deepEqual(r.escrituras.filter((e) => e.includes("/productos/1")), []);
});

test("despublicado por página: con --sin-paginas no se republica", async () => {
	const r = await ejecutar([producto("1", "Squishy de gato", { status: "draft", notas: PAGINA_FUERA })], ["--sin-paginas"]);
	assert.equal(r.items.get("1").status, "draft", r.texto);
});

test("despublicado por página: vuelve cuando la página existe", async () => {
	const r = await ejecutar([producto("1", "Squishy de gato", { status: "draft", notas: PAGINA_FUERA }), ...relleno()]);
	assert.equal(r.items.get("1").status, "published", r.texto);
});

test("despublicado por página y sigue a 404: no se reescribe cada día", async () => {
	const r = await ejecutar([producto("1", "Squishy de gato", { status: "draft", notas: PAGINA_FUERA, pagina: 404 }), ...relleno()]);
	assert.equal(r.items.get("1").status, "draft");
	assert.equal(r.items.get("1").data.notas, PAGINA_FUERA);
	assert.deepEqual(r.escrituras.filter((e) => e.includes("/productos/1")), []);
});

test("una copia antigua despublicada por página (hoy captcha) no le quita el sitio a la copia viva", async () => {
	const r = await ejecutar([
		producto("1", "Alfombrilla de ratón ergonómica con dibujos", { creado: "2026-10-01T00:00:00Z", status: "draft", notas: PAGINA_FUERA, pagina: "captcha" }),
		producto("2", "Alfombrilla de ratón ergonómica con dibujos (otro modelo)", { creado: "2026-11-01T00:00:00Z" }),
		...relleno(),
	]);
	assert.equal(r.items.get("2").status, "published", r.texto);
	assert.equal(r.items.get("1").status, "draft", r.texto);
});

test("se queda la copia que ya tiene foto, no la que solo la tiene en la API", async () => {
	const r = await ejecutar(
		[
			producto("1", "Alfombrilla de ratón ergonómica con dibujos", { creado: "2026-10-01T00:00:00Z", foto: false }),
			producto("2", "Alfombrilla de ratón ergonómica con dibujos (otro modelo)", { creado: "2026-11-01T00:00:00Z" }),
			...relleno(),
		],
		[],
		{ mediaFalla: true },
	);
	assert.equal(r.items.get("2").status, "published", r.texto);
	assert.match(r.items.get("1").data.notas ?? "", /duplicado de «Alfombrilla de ratón ergonómica con dibujos \(otro modelo\)»/);
});

test("una copia publicada con nota de duplicado (despublicación a medias) se vuelve a despublicar", async () => {
	const r = await ejecutar([
		producto("1", "Alfombrilla de ratón ergonómica con dibujos", { creado: "2026-10-01T00:00:00Z" }),
		producto("2", "Alfombrilla de ratón ergonómica con dibujos (otro modelo)", { creado: "2026-11-01T00:00:00Z", notas: "[duplicado de «Alfombrilla de ratón ergonómica con dibujos» (1) 2026-12-02]" }),
		...relleno(),
	]);
	assert.equal(r.items.get("2").status, "draft", r.texto);
});

test("el límite del 40 % solo cuenta los publicados, no los ya despublicados por la página", async () => {
	const fuera = (id, t) => producto(id, t, { status: "draft", notas: PAGINA_FUERA, pagina: 404 });
	const r = await ejecutar([
		fuera("1", "Peluche de foca"),
		fuera("2", "Lámpara de gato"),
		fuera("3", "Taza navideña"),
		producto("4", "Mochila de oso", { pagina: 404 }),
		producto("5", "Agenda Kinbor", { pagina: 404 }),
		producto("6", "Peluche Gengar"),
		producto("7", "Taza de cristal japonesa"),
		producto("8", "Squishy de gato"),
		producto("9", "Pulsera de la suerte"),
		producto("10", "Diadema de orejas"),
	]);
	assert.equal(r.items.get("4").status, "draft", r.texto);
	assert.equal(r.items.get("5").status, "draft", r.texto);
});

test("si AliExpress bloquea muchas páginas seguidas, deja de pedirlas", async () => {
	const nombres = "gato perro pato oso foca rana zorro lobo koala panda tigre leon mono cerdo vaca oveja cabra pollo gallo pavo buho loro pez pulpo erizo conejo raton ardilla nutria castor".split(" ");
	const r = await ejecutar(nombres.map((n, i) => producto(String(i + 1), `Peluche ${n}`, { pagina: "captcha" })));
	assert.equal(nombres.length, 30);
	assert.equal(r.paginasPedidas.length, 25, r.texto);
	assert.match(r.texto, /deja de comprobar páginas/);
	assert.deepEqual(r.escrituras, []);
});
