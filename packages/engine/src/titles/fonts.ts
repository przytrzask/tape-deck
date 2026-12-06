import type { TitleFontValue } from "@tape-deck/domain";

const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

const LATIN_EXT =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

export interface TitleTypeface {
  readonly family: string;
  readonly weight: string;
}

export const TITLE_TYPEFACES: Readonly<Record<TitleFontValue, TitleTypeface>> =
  {
    CAMCORDER: { family: "Tape Deck Camcorder", weight: "400" },
    SANS: { family: "Tape Deck Sans", weight: "800" },
  };

const FACES = [
  {
    range: LATIN,
    typeface: TITLE_TYPEFACES.CAMCORDER,
    url: new URL(
      "../../assets/fonts/vt323-latin-400-normal.woff2",
      import.meta.url
    ),
  },
  {
    range: LATIN_EXT,
    typeface: TITLE_TYPEFACES.CAMCORDER,
    url: new URL(
      "../../assets/fonts/vt323-latin-ext-400-normal.woff2",
      import.meta.url
    ),
  },
  {
    range: LATIN,
    typeface: TITLE_TYPEFACES.SANS,
    url: new URL(
      "../../assets/fonts/inter-latin-800-normal.woff2",
      import.meta.url
    ),
  },
  {
    range: LATIN_EXT,
    typeface: TITLE_TYPEFACES.SANS,
    url: new URL(
      "../../assets/fonts/inter-latin-ext-800-normal.woff2",
      import.meta.url
    ),
  },
] as const;

export const typefaceCss = (font: TitleFontValue, px: number) => {
  const { family, weight } = TITLE_TYPEFACES[font];

  return `${weight} ${px}px "${family}"`;
};

const sameFace = (
  face: FontFace,
  family: string,
  range: string,
  weight: string
) =>
  face.family.replaceAll('"', "") === family &&
  face.weight === weight &&
  face.unicodeRange.replaceAll(" ", "").toUpperCase() === range.toUpperCase();

export const loadTitleFonts = (
  fonts: FontFaceSet
): Promise<readonly FontFace[]> =>
  Promise.all(
    FACES.map(({ range, typeface, url }) => {
      const known = [...fonts].find((face) =>
        sameFace(face, typeface.family, range, typeface.weight)
      );

      if (known !== undefined) {
        return known.load();
      }

      const face = new FontFace(typeface.family, `url("${url.href}")`, {
        unicodeRange: range,
        weight: typeface.weight,
      });

      fonts.add(face);

      return face.load();
    })
  );
