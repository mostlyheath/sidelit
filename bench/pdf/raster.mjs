// The Playwright driver adds these methods to the two production worker builds.
// Only timings and dimensions cross the worker boundary.
const decode = `async createImageData(...args) {
  const begin = performance.now();
  const image = await this.profiledImage(...args);
  self.postMessage({ probe: "pdf-image", pixels: image.width * image.height, elapsed: performance.now() - begin });
  return image;
}
async profiledImage(`;

// This includes reading and decoding the soft mask. Skipping the alpha writes
// still requires proving that every sample is opaque.
const opacity = `async fillOpacity(...args) {
  const begin = performance.now();
  const packed = await this.profiledOpacity(...args);
  if (this.smask) self.postMessage({ probe: "pdf-mask", packed: packed === true, elapsed: performance.now() - begin });
  return packed;
}
async profiledOpacity(`;

const scale = `_scaleImage(...args) {
  const begin = performance.now();
  const result = this.profiledScale(...args);
  self.postMessage({ probe: "pdf-scale", elapsed: performance.now() - begin });
  return result;
}
profiledScale(`;

export async function instrumentRaster(page) {
  await page.route(/\/pdf\.(worker|renderer)(?:\.min)?-[\w-]+\.m?js$/, async route => {
    const response = await route.fetch();
    const script = await response.text();
    const parser = route.request().url().includes("pdf.worker");
    const pattern = parser ? /async createImageData\(/g : /(?<=\})_scaleImage\(/g;
    if (script.match(pattern)?.length !== 1) throw Error("Review PDF.js raster probe targets");
    let body = script.replace(pattern, parser ? decode : scale);
    if (parser) {
      const mask = /async fillOpacity\(/g;
      if (body.match(mask)?.length !== 1) throw Error("Review PDF.js soft mask probe target");
      body = body.replace(mask, opacity);
    }
    await route.fulfill({ response, body });
  });
}
