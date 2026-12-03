/**
 * Productos repetidos por nombre: el mismo producto importado varias veces con nombres casi iguales.
 *
 * Se comparan las palabras con significado de cada título (sin acentos ni mayúsculas, sin lo que va
 * entre paréntesis, sin «otro modelo» / «3.er modelo», tamaños, cantidades ni palabras de relleno).
 * Dos productos son el mismo si comparten al menos el UMBRAL de sus palabras (comunes / todas).
 * Ejemplos: «Alfombrilla … con dibujos» y «… (otro modelo)» → 1; «Squishy de pollito amarillo» y
 * «… blandito» → 0,75; «Squishy de pato blandito» y «Squishy de pato antiestrés» → 0,5 (distintos).
 */

export const UMBRAL = 0.75;

const RELLENO = new Set(
	"de del la el los las con y en para por a un una unos unas otro otra modelo kawaii".split(" "),
);

/** Palabras con significado de un título. */
export function palabrasTitulo(titulo) {
	const texto = String(titulo ?? "")
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/\([^)]*\)/g, " ")
		.replace(/\b\d+\s*\.?\s*(?:o|º|er|a|ª)?\s*modelo\b/g, " ")
		.replace(/\b\d+(?:[.,]\d+)?\s*(?:cm|mm|ml|l|uds?|x)?\b/g, " ");
	return new Set((texto.match(/[a-zñ]+/g) ?? []).filter((p) => p.length > 2 && !RELLENO.has(p)));
}

/** Parecido entre dos títulos, de 0 a 1 (0 si alguno se queda sin palabras). */
export function similitud(a, b) {
	const A = palabrasTitulo(a);
	const B = palabrasTitulo(b);
	if (!A.size || !B.size) return 0;
	let comunes = 0;
	for (const p of A) if (B.has(p)) comunes++;
	return comunes / (A.size + B.size - comunes);
}

/**
 * Orden de preferencia para quedarse con una copia: la que ya tiene foto, la publicada, la que
 * tiene foto en la API, la más antigua, y por id para desempatar.
 */
const primero = (campo) => (x, y) => (Boolean(x[campo]) === Boolean(y[campo]) ? 0 : x[campo] ? -1 : 1);
const mejor = (x, y) =>
	primero("conFoto")(x, y) ||
	primero("publicado")(x, y) ||
	primero("fotoApi")(x, y) ||
	String(x.creado).localeCompare(String(y.creado)) ||
	String(x.id).localeCompare(String(y.id));

/**
 * @param {Array<{id: string, titulo: string, conFoto: boolean, publicado?: boolean, fotoApi?: boolean, creado: string}>} productos
 * @returns {Map<string, string>} id de cada copia que sobra → id de la que se queda
 */
export function agruparDuplicados(productos, umbral = UMBRAL) {
	const padre = new Map(productos.map((p) => [p.id, p.id]));
	const raiz = (id) => {
		while (padre.get(id) !== id) id = padre.get(id);
		return id;
	};
	const palabras = productos.map((p) => palabrasTitulo(p.titulo));
	for (let i = 0; i < productos.length; i++) {
		for (let j = i + 1; j < productos.length; j++) {
			const A = palabras[i];
			const B = palabras[j];
			if (!A.size || !B.size) continue;
			let comunes = 0;
			for (const p of A) if (B.has(p)) comunes++;
			if (comunes / (A.size + B.size - comunes) >= umbral) padre.set(raiz(productos[i].id), raiz(productos[j].id));
		}
	}
	const grupos = new Map();
	for (const p of productos) {
		const r = raiz(p.id);
		if (!grupos.has(r)) grupos.set(r, []);
		grupos.get(r).push(p);
	}
	const sobran = new Map();
	for (const grupo of grupos.values()) {
		if (grupo.length < 2) continue;
		const [queda, ...resto] = [...grupo].sort(mejor);
		for (const p of resto) sobran.set(p.id, queda.id);
	}
	return sobran;
}
