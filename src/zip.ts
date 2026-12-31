// Just enough of zip to open a Word file and to write one, with what the browser already has.

const u16 = (d: DataView, i: number) => d.getUint16(i, true), u32 = (d: DataView, i: number) => d.getUint32(i, true);

async function through(data: Uint8Array, stream: GenericTransformStream): Promise<Uint8Array> {
	const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array>));
	return new Uint8Array(await out.arrayBuffer());
}

export class Zip {
	private files = new Map<string, { method: number; data: Uint8Array }>();

	static open(buffer: ArrayBuffer): Zip {
		const d = new DataView(buffer), zip = new Zip();
		let end = buffer.byteLength - 22;
		while (end >= 0 && u32(d, end) !== 0x06054b50) end--;
		if (end < 0) throw new Error("not a zip file");
		let at = u32(d, end + 16);
		for (let n = u16(d, end + 10); n > 0; n--) {
			if (u32(d, at) !== 0x02014b50) throw new Error("damaged zip file");
			const size = u32(d, at + 20), nameLen = u16(d, at + 28), local = u32(d, at + 42);
			const name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLen));
			const from = local + 30 + u16(d, local + 26) + u16(d, local + 28);
			zip.files.set(name.replace(/\\/g, "/").replace(/^\//, ""), { method: u16(d, at + 10), data: new Uint8Array(buffer, from, size) });
			at += 46 + nameLen + u16(d, at + 30) + u16(d, at + 32);
		}
		return zip;
	}
	has(name: string): boolean {
		return this.files.has(name);
	}
	async text(name: string): Promise<string | null> {
		const f = this.files.get(name);
		if (!f) return null;
		if (f.method !== 0 && f.method !== 8) throw new Error("unknown zip method " + f.method);
		const raw = f.method === 0 ? f.data : await through(f.data, new DecompressionStream("deflate-raw"));
		return new TextDecoder(raw[0] === 0xff && raw[1] === 0xfe ? "utf-16le" : raw[0] === 0xfe && raw[1] === 0xff ? "utf-16be" : "utf-8").decode(raw);
	}
}

let table: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
	if (!table) {
		table = new Uint32Array(256);
		for (let i = 0; i < 256; i++) {
			let c = i;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			table[i] = c;
		}
	}
	let c = 0xffffffff;
	for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

export async function writeZip(files: [string, string][], when = new Date()): Promise<ArrayBuffer> {
	const enc = new TextEncoder(), parts: Uint8Array[] = [], index: Uint8Array[] = [];
	const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
	const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
	let at = 0, dir = 0;
	for (const [path, text] of files) {
		const name = enc.encode(path), raw = enc.encode(text), data = await through(raw, new CompressionStream("deflate-raw"));
		const head = (sign: number, extra: number) => {
			const b = new Uint8Array(extra + name.length), d = new DataView(b.buffer), o = sign === 0x02014b50 ? 2 : 0;
			d.setUint32(0, sign, true);
			if (o) d.setUint16(4, 20, true);
			d.setUint16(4 + o, 20, true);
			d.setUint16(6 + o, 0x800, true); // names are UTF-8
			d.setUint16(8 + o, 8, true);
			d.setUint16(10 + o, time, true);
			d.setUint16(12 + o, date, true);
			d.setUint32(14 + o, crc32(raw), true);
			d.setUint32(18 + o, data.length, true);
			d.setUint32(22 + o, raw.length, true);
			d.setUint16(26 + o, name.length, true);
			if (o) d.setUint32(42, at, true);
			b.set(name, extra);
			return b;
		};
		const local = head(0x04034b50, 30), central = head(0x02014b50, 46);
		parts.push(local, data);
		index.push(central);
		at += local.length + data.length;
		dir += central.length;
	}
	const end = new Uint8Array(22), d = new DataView(end.buffer);
	d.setUint32(0, 0x06054b50, true);
	d.setUint16(8, files.length, true);
	d.setUint16(10, files.length, true);
	d.setUint32(12, dir, true);
	d.setUint32(16, at, true);
	return new Blob([...parts, ...index, end] as BlobPart[]).arrayBuffer();
}
