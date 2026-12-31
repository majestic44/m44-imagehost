export const formats = {
  png: { label: "PNG", mime: "image/png", extension: "png" },
  jpeg: { label: "JPEG", mime: "image/jpeg", extension: "jpg" },
  webp: { label: "WebP", mime: "image/webp", extension: "webp" },
};

export const imageDefaults = {
  rotation: 0, flipX: false, flipY: false, ratio: "original",
  focusX: 50, focusY: 50, brightness: 100, contrast: 100, saturation: 100, edge: "",
};

export const wallDefaults = { columns: "2", rows: "2", width: "512", height: "288", fit: "cover", matte: "#000000" };

export function imageGeometry(source, edit) {
  const sideways = edit.rotation % 180 !== 0;
  const width = sideways ? source.height : source.width;
  const height = sideways ? source.width : source.height;
  const [horizontal, vertical] = edit.ratio.split(":").map(Number);
  const ratio = horizontal / vertical || width / height;
  const cropWidth = Math.min(width, height * ratio);
  const cropHeight = Math.min(height, width / ratio);
  const edge = edit.edge === "" ? Math.min(4096, Math.max(cropWidth, cropHeight)) : Number(edit.edge);
  const scale = edge / Math.max(cropWidth, cropHeight);
  return {
    width,
    height,
    crop: {
      x: (width - cropWidth) * edit.focusX / 100,
      y: (height - cropHeight) * edit.focusY / 100,
      width: cropWidth,
      height: cropHeight,
    },
    output: {
      width: Math.max(1, Math.round(cropWidth * scale)),
      height: Math.max(1, Math.round(cropHeight * scale)),
    },
    valid: edit.edge === "" || (Number.isInteger(edge) && edge >= 1 && edge <= 4096),
  };
}

export function wallGeometry(layout) {
  const { columns, rows, width, height } = Object.fromEntries(
    ["columns", "rows", "width", "height"].map((key) => [key, Number(layout[key])]),
  );
  if (![columns, rows, width, height].every(Number.isInteger)
    || columns < 1 || columns > 8 || rows < 1 || rows > 8
    || width < 32 || width > 2048 || height < 32 || height > 2048) return null;
  const fullWidth = columns * width;
  const fullHeight = rows * height;
  if (fullWidth * fullHeight > 16 * 1024 ** 2 || Math.max(fullWidth, fullHeight) > 8192) return null;
  return { columns, rows, width, height, fullWidth, fullHeight, count: columns * rows };
}

export function fitRect(source, width, height, fit) {
  if (fit === "stretch") return { x: 0, y: 0, width, height };
  const scale = (fit === "contain" ? Math.min : Math.max)(width / source.width, height / source.height);
  const imageWidth = source.width * scale;
  const imageHeight = source.height * scale;
  return { x: (width - imageWidth) / 2, y: (height - imageHeight) / 2, width: imageWidth, height: imageHeight };
}

export function screenAt(index, columns) {
  return { row: Math.floor(index / columns), column: index % columns };
}

function contextFor(canvas, width, height) {
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d", { willReadFrequently: false });
}

function adjustPixels(context, width, height, { brightness, contrast, saturation }) {
  if (brightness === 100 && contrast === 100 && saturation === 100) return;
  const exposure = brightness / 100;
  const contrastScale = contrast / 100;
  const colorAmount = saturation / 100;
  const frame = context.getImageData(0, 0, width, height);
  const pixels = frame.data;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const red = (pixels[offset] * exposure - 127.5) * contrastScale + 127.5;
    const green = (pixels[offset + 1] * exposure - 127.5) * contrastScale + 127.5;
    const blue = (pixels[offset + 2] * exposure - 127.5) * contrastScale + 127.5;
    const gray = red * 0.2126 + green * 0.7152 + blue * 0.0722;
    pixels[offset] = gray + (red - gray) * colorAmount;
    pixels[offset + 1] = gray + (green - gray) * colorAmount;
    pixels[offset + 2] = gray + (blue - gray) * colorAmount;
  }
  context.putImageData(frame, 0, 0);
}

function sizeForPreview(width, height, preview) {
  const scale = preview ? Math.min(1, 1200 / Math.max(width, height)) : 1;
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

export function drawImageEdit(canvas, bitmap, edit, format, preview = false) {
  const geometry = imageGeometry(bitmap, edit);
  const { width: frameWidth, height: frameHeight, crop, output, valid } = geometry;
  const [width, height] = valid
    ? sizeForPreview(output.width, output.height, preview)
    : sizeForPreview(Math.round(crop.width), Math.round(crop.height), true);
  const ctx = contextFor(canvas, width, height);
  ctx.save();
  ctx.scale(width / crop.width, height / crop.height);
  ctx.translate(frameWidth / 2 - crop.x, frameHeight / 2 - crop.y);
  ctx.scale(edit.flipX ? -1 : 1, edit.flipY ? -1 : 1);
  ctx.rotate(edit.rotation * Math.PI / 180);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  ctx.restore();
  adjustPixels(ctx, width, height, edit);
  if (format === "jpeg") {
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }
}

export function drawWall(canvas, bitmap, layout, grid, screen) {
  const [width, height] = screen ? [grid.width, grid.height] : sizeForPreview(grid.fullWidth, grid.fullHeight, true);
  const ctx = contextFor(canvas, width, height);
  ctx.fillStyle = layout.matte;
  ctx.fillRect(0, 0, width, height);
  if (screen) ctx.translate(-screen.column * grid.width, -screen.row * grid.height);
  else ctx.scale(width / grid.fullWidth, height / grid.fullHeight);
  const rect = fitRect(bitmap, grid.fullWidth, grid.fullHeight, layout.fit);
  ctx.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height);
}

export function encodeCanvas(canvas, format) {
  const { mime } = formats[format];
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob?.type !== mime) reject(new Error("This browser could not export that format. Try PNG."));
    else resolve(blob);
  }, mime, 0.92));
}

export function fileStem(name) {
  return name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 80) || "image";
}

export function exportFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function openBitmap(blob) {
  if (!blob || blob.size > 25 * 1024 ** 2) throw new Error("Choose an image up to 25 MiB.");
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const ascii = (start, end) => String.fromCharCode(...header.slice(start, end));
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => header[index] === byte);
  const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  const webp = ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  if (!(png || jpeg || webp)) throw new Error("Choose a PNG, JPEG, or WebP image.");
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error("The image could not be decoded.");
  }
  if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 32 * 1024 ** 2 || Math.max(bitmap.width, bitmap.height) > 8192) {
    bitmap.close();
    throw new Error("Use an image up to 32 megapixels and 8192 pixels per side.");
  }
  return bitmap;
}
