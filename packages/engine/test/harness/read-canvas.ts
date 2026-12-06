const CHUNK = 0x80_00;

export const readCanvas = (canvas: OffscreenCanvas | HTMLCanvasElement) => {
  const gl = canvas.getContext("webgl2");

  if (!(gl instanceof WebGL2RenderingContext)) {
    return "";
  }

  const { height, width } = canvas;
  const bottomUp = new Uint8Array(width * height * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bottomUp);
  const topDown = new Uint8Array(bottomUp.length);
  const row = width * 4;

  for (let y = 0; y < height; y += 1) {
    topDown.set(
      bottomUp.subarray((height - 1 - y) * row, (height - y) * row),
      y * row
    );
  }

  let binary = "";

  for (let at = 0; at < topDown.length; at += CHUNK) {
    binary += String.fromCodePoint(...topDown.subarray(at, at + CHUNK));
  }

  return btoa(binary);
};
