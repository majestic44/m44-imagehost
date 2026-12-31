import { createHash } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import decodeIco from "decode-ico";
import { SaxesParser } from "saxes";
import sharp from "sharp";
import { assetRules } from "../src/branding/identity.js";

export const objectId = /^[a-f0-9]{64}$/;
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const paths = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const numeric = new Set(["width", "height", "viewBox", "x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "rx", "ry", "points", "opacity", "fill-opacity", "stroke-opacity", "stroke-width", "stroke-miterlimit"]);
const paint = new Set(["fill", "stroke"]);
const choices = {
  "fill-rule": /^(nonzero|evenodd)$/,
  "stroke-linecap": /^(butt|round|square)$/,
  "stroke-linejoin": /^(miter|round|bevel)$/,
  transform: /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([0-9eE+.,\s-]+\)\s*)+$/,
  d: /^[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]+$/,
};

export class ImageError extends Error {
  status = 422;
}

function resizeSvg(bytes, pixels) {
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const parser = new SaxesParser({ xmlns: true });
  const elements = [];
  let count = 0;
  let depth = 0;

  const reject = () => { throw new ImageError("SVG must use only basic shapes, paths, and inline colors."); };
  for (const event of ["doctype", "processinginstruction", "cdata"]) parser.on(event, reject);
  parser.on("text", (value) => { if (value.trim()) reject(); });
  parser.on("error", reject);
  parser.on("opentag", ({ local, prefix, uri, attributes }) => {
    if (++count > 2000 || ++depth > 24 || prefix || uri !== "http://www.w3.org/2000/svg" ||
        !paths.has(local) || (local === "svg") !== (depth === 1)) reject();

    const output = [];
    const dimensions = {};
    for (const { name, value } of Object.values(attributes)) {
      if (name === "xmlns" && depth === 1 && value === uri) continue;
      const validNumeric = numeric.has(name) && /^[0-9eE+.,\s-]+(?:px)?$/.test(value);
      const validPaint = paint.has(name) && /^(#[0-9a-f]{3,8}|[a-z]{1,24}|rgba?\([0-9., %]+\))$/i.test(value);
      if (!(validNumeric || validPaint || (Object.hasOwn(choices, name) && choices[name].test(value)))) reject();
      if (depth === 1 && ["width", "height", "viewBox"].includes(name)) dimensions[name] = value;
      else output.push(`${name}="${value}"`);
    }
    if (depth === 1) {
      const viewBox = dimensions.viewBox?.trim().split(/[\s,]+/).map(Number);
      const width = dimensions.width ? Number(dimensions.width.replace(/px$/, "")) : viewBox?.[2];
      const height = dimensions.height ? Number(dimensions.height.replace(/px$/, "")) : viewBox?.[3];
      if (![width, height].every((value) => Number.isFinite(value) && value >= 1 && value <= pixels) ||
          (viewBox && (viewBox.length !== 4 || !viewBox.every(Number.isFinite) || viewBox[2] <= 0 || viewBox[3] <= 0))) {
        throw new ImageError(`SVG dimensions must be between 1 and ${pixels} pixels.`);
      }
      output.unshift(`xmlns="${uri}" width="${Math.round(width)}" height="${Math.round(height)}"`);
      if (viewBox) output.push(`viewBox="${viewBox.join(" ")}"`);
    }
    elements.push(`<${local}${output.length ? " " + output.join(" ") : ""}>`);
  });
  parser.on("closetag", ({ local }) => { elements.push(`</${local}>`); depth--; });
  parser.write(xml).close();
  return Buffer.from(elements.join(""));
}

function icoFrames(bytes) {
  if (bytes.length < 22) throw new ImageError("Invalid ICO file.");
  const count = bytes.readUInt16LE(4);
  if (count < 1 || count > 16 || 6 + 16 * count > bytes.length) throw new ImageError("Invalid ICO directory.");
  for (let index = 0; index < count; index++) {
    const entry = 6 + index * 16;
    const length = bytes.readUInt32LE(entry + 8);
    const start = bytes.readUInt32LE(entry + 12);
    if (start < 6 + 16 * count || length < 8 || start + length > bytes.length) {
      throw new ImageError("Invalid ICO frame.");
    }
    if (!bytes.subarray(start, start + 8).equals(png)) {
      const width = bytes[entry] || 256;
      const height = bytes[entry + 1] || 256;
      if (length < 40 || bytes.readUInt32LE(start) !== 40 || bytes.readInt32LE(start + 4) !== width ||
          bytes.readInt32LE(start + 8) !== height * 2 || bytes.readUInt32LE(start + 16) !== 0) {
        throw new ImageError("Unsupported ICO bitmap.");
      }
    }
  }
  return decodeIco(bytes);
}

export async function validateImage(file, kind, uploadLimitMb = 10) {
  const rules = assetRules[kind === "profile" ? "logo" : kind] ?? { mb: uploadLimitMb, pixels: 4096 };
  if (!file?.buffer?.length || file.buffer.length > rules.mb * 1024 * 1024) {
    throw new ImageError(`Select an image up to ${rules.mb} MB.`);
  }
  const bytes = file.buffer;
  const options = { failOn: "warning", limitInputPixels: rules.pixels ** 2 };
  const svg = kind !== "library" && /^\s*(?:<\?xml\b|<svg\b|<!--)/.test(bytes.subarray(0, 1024).toString());
  const ico = kind === "favicon" && bytes.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]));
  try {
    if (ico) {
      const results = [];
      for (const frame of icoFrames(bytes)) {
        const data = Buffer.from(frame.data);
        const pipeline = frame.type === "png"
          ? sharp(data, options)
          : sharp(data, { ...options, raw: { width: frame.width, height: frame.height, channels: 4 } });
        const info = await pipeline.metadata();
        if (info.width !== frame.width || info.height !== frame.height || (info.pages ?? 1) !== 1 ||
            (frame.type === "png" && info.format !== "png")) throw new ImageError("Invalid ICO frame.");
        results.push({ size: frame.width * frame.height, bytes: await pipeline.png().toBuffer() });
      }
      return { bytes: results.sort((a, b) => b.size - a.size)[0].bytes, extension: "png" };
    }

    const pipeline = sharp(svg ? resizeSvg(bytes, rules.pixels) : bytes, options);
    const info = await pipeline.metadata();
    if (!(svg ? info.format === "svg" : ["png", "jpeg", "webp"].includes(info.format)) ||
        !info.width || !info.height || Math.max(info.width, info.height) > rules.pixels ||
        (info.pages ?? 1) !== 1) throw new ImageError(`Use a supported still image up to ${rules.pixels} × ${rules.pixels} pixels.`);
    const extension = svg || kind === "profile" ? "png" : info.format;
    const { data, info: output } = await pipeline.rotate().toFormat(extension).toBuffer({ resolveWithObject: true });
    return { bytes: data, extension, width: output.width, height: output.height };
  } catch (error) {
    if (error instanceof ImageError) throw error;
    throw new ImageError("The image is damaged or uses an unsupported format.");
  }
}

export const mime = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };

export function filesystemStorage(root) {
  function location(image) {
    const id = createHash("sha256").update(image.bytes).digest("hex");
    const dir = join(root,id.slice(0,2));
    return { id, dir, temporary:join(dir,randomUUID()+".tmp") };
  }
  return {
    putSync(image) {
      const { id,dir,temporary } = location(image);
      mkdirSync(dir,{recursive:true,mode:0o700});
      try {
        writeFileSync(temporary,image.bytes,{flag:"wx",mode:0o600,flush:true});
        renameSync(temporary,join(dir,id));
      } finally {
        rmSync(temporary,{force:true});
      }
      return { id,mime:mime[image.extension] };
    },
    get: (id) => readFile(join(root, id.slice(0, 2), id)),
    removeSync: (id) => {
      if (!objectId.test(id)) throw new Error("Invalid object identifier.");
      rmSync(join(root,id.slice(0,2),id),{force:true});
    },
  };
}
