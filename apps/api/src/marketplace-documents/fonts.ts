/** The fonts of the marketplace's PDFs, read once when the module loads and shared by every document. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
/** DejaVu Sans, regular and bold: unlike pdf-lib's standard fonts it prints letters beyond WinAnsi. */
export const FONTS = {
  regular: readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")),
  bold: readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf")),
};
