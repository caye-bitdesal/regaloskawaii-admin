import assert from "node:assert/strict";
import { test } from "node:test";
import { agruparDuplicados, palabrasTitulo, similitud } from "./duplicados.mjs";

test("«(otro modelo)» no distingue: es el mismo producto", () => {
	assert.equal(similitud("Alfombrilla de ratón ergonómica con dibujos", "Alfombrilla de ratón ergonómica con dibujos (otro modelo)"), 1);
});

test("«3.er modelo» y «4.º modelo» tampoco distinguen", () => {
	assert.equal(similitud("Squishy de tarrina de helado y pastel (3.er modelo)", "Squishy de tarrina de helado y pastel (4.º modelo)"), 1);
});

test("una palabra de más sigue siendo el mismo producto", () => {
	assert.ok(similitud("Squishy de pollito amarillo", "Squishy de pollito amarillo blandito") >= 0.75);
});

test("productos distintos con el mismo animal no coinciden", () => {
	assert.ok(similitud("Squishy de pato blandito", "Squishy de pato antiestrés") < 0.75);
	assert.ok(similitud("Squishy jumbo de bollo de leche", "Squishy gigante de bollo de leche") < 0.75);
});

test("un título sin palabras útiles no coincide con nada", () => {
	assert.equal(similitud("", "x"), 0);
	assert.equal(similitud("de con (otro modelo)", "de con (otro modelo)"), 0);
	assert.doesNotThrow(() => similitud("1 unidad", "1 unidad"));
});

test("las palabras se comparan sin acentos ni mayúsculas", () => {
	assert.deepEqual([...palabrasTitulo("Ratón ERGONÓMICA 45cm")].sort(), ["ergonomica", "raton"]);
});

const p = (id, titulo, conFoto, creado) => ({ id, titulo, conFoto, creado });

test("se queda la copia con foto y, entre ellas, la más antigua; da igual el orden", () => {
	const lista = [
		p("A", "Lámpara de mesa de gato negro", false, "2026-10-01T00:00:00Z"),
		p("B", "Lámpara de mesa de gato negro", true, "2026-10-02T00:00:00Z"),
		p("C", "Lámpara de mesa de gato negro (otro modelo)", true, "2026-10-03T00:00:00Z"),
	];
	const esperado = new Map([["A", "B"], ["C", "B"]]);
	assert.deepEqual(agruparDuplicados(lista), esperado);
	assert.deepEqual(agruparDuplicados([...lista].reverse()), esperado);
});

test("los grupos son transitivos", () => {
	const lista = [
		p("A", "Squishy de pollito amarillo", true, "2026-10-01T00:00:00Z"),
		p("B", "Squishy de pollito amarillo blandito", true, "2026-10-02T00:00:00Z"),
		p("C", "Squishy de pollito amarillo blandito grande", true, "2026-10-03T00:00:00Z"),
	];
	assert.ok(similitud(lista[0].titulo, lista[2].titulo) < 0.75);
	assert.deepEqual(agruparDuplicados(lista), new Map([["B", "A"], ["C", "A"]]));
});

test("sin parecidos no hay duplicados", () => {
	assert.equal(agruparDuplicados([p("A", "Peluche Gengar 24 cm", true, "x"), p("B", "Agenda semanal Kinbor", true, "y")]).size, 0);
});
