// The paintings Yarn brings for the panel of pinned notes. All by Claude Monet, from The Met's
// open-access collection (public domain), cropped and made small; they are built into main.js.
import bordighera from "./pictures/bordighera.webp"; // Palm Trees at Bordighera
import lilies from "./pictures/lilies.webp"; // Water Lilies
import poplars from "./pictures/poplars.webp"; // The Four Trees
import seine from "./pictures/seine.webp"; // Morning on the Seine near Giverny

export const PAINTINGS = [poplars, bordighera, seine, lilies];

/** One of a list for each day, in turn. A day starts at four in the morning, so a late evening keeps its picture. */
export function ofTheDay<T>(list: T[], now = new Date()): T {
	const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60000 - 4 * 3600000) / 86400000);
	return list[day % list.length];
}
