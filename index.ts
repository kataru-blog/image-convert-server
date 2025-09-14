import sharp from "sharp";
import { Hono } from "hono";
import { cors } from "hono/cors";

const PORT = 3000;
const SAVE_DIR = "./convert-image";

const SIZES = {
  mobile: 768,
  tablet: 1024,
  pc: 1920,
  thumbnail: 320,
} as const;

type ImageResponse = {
  mobile: string;
  tablet: string;
  pc: string;
  thumbnail: string;
  original: string;
};

const ALLOWLIST = ["https://kataru.dev", "https://admin.kataru.dev"];

const ensureDir = async (dir: string) => {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dir, { recursive: true });
};

const toSafeName = (s: string) =>
  s.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);

const uuid = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);

await ensureDir(SAVE_DIR);

const app = new Hono();

app.use(
  "*",
  cors({
    origin: (origin) => {
      if (!origin) return null;
      return ALLOWLIST.includes(origin) ? origin : null;
    },
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type"],
    maxAge: 86400,
  })
);

app.get("/health", (c) => c.text("ok"));

app.get("/files/:path{.+}", async (c) => {
  const requested = c.req.param("path");
  if (requested.includes("..")) {
    return c.text("Invalid path", 400);
  }

  const file = Bun.file(`${SAVE_DIR}/${requested}`);
  if (!(await file.exists())) {
    return c.text("Not found", 404);
  }

  return new Response(file, {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
});

app.post("/convert", async (c) => {
  try {
    const form = await c.req.formData();
    const file = form.get("image");
    if (!file || !(file instanceof File)) {
      return c.json({ error: 'Missing file field "image"' }, 400);
    }

    const id = uuid();
    const originalName = toSafeName(file.name || "upload");
    const base = originalName.replace(/\.[^.]+$/, "") + "_" + id;

    const inputBuf = Buffer.from(await file.arrayBuffer());

    const originalFile = `${base}_original.webp`;
    await sharp(inputBuf).webp().toFile(`${SAVE_DIR}/${originalFile}`);

    const entries = await Promise.all(
      (Object.entries(SIZES) as [keyof typeof SIZES, number][]).map(
        async ([key, width]) => {
          const out = `${base}_${key}.webp`;
          await sharp(inputBuf)
            .resize({ width, withoutEnlargement: true })
            .webp({ quality: 85 })
            .toFile(`${SAVE_DIR}/${out}`);
          return [key, out] as const;
        }
      )
    );

    const map = Object.fromEntries(entries) as Record<
      keyof typeof SIZES,
      string
    >;

    const response: ImageResponse = {
      mobile: `/files/${map.mobile}`,
      tablet: `/files/${map.tablet}`,
      pc: `/files/${map.pc}`,
      thumbnail: `/files/${map.thumbnail}`,
      original: `/files/${originalFile}`,
    };

    return c.json(response);
  } catch (err) {
    console.error(err);
    return c.json({ error: "Image processing failed" }, 500);
  }
});

export default {
  port: PORT,
  fetch: app.fetch,
};

console.log(`🚀 Image server listening on http://0.0.0.0:${PORT}`);
