export interface GlNodeInstance {
  x: number;
  y: number;
  radius: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface GlLineSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

export function hexToRgbNorm(hex: string): [number, number, number] {
  const cleaned = hex.replace("#", "");
  if (cleaned.length !== 6) return [0.65, 0.55, 0.98];
  const n = parseInt(cleaned, 16);
  if (Number.isNaN(n)) return [0.65, 0.55, 0.98];
  return [
    ((n >> 16) & 255) / 255,
    ((n >> 8) & 255) / 255,
    (n & 255) / 255,
  ];
}

// Vertices are uploaded pre-centered relative to camera (aRelPos = worldPos - camPos in Float64)
// so deep zoom up to 10,000,000x remains jitter-free in WebGL2 Float32 shaders.
const NODE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQuad;
layout(location = 1) in vec2 aRelPos;
layout(location = 2) in float aRadius;
layout(location = 3) in vec4 aColor;

uniform vec2 uResolution;
uniform float uZoom;

out vec2 vLocal;
out vec4 vColor;

void main() {
  vec2 screen = aRelPos * uZoom + uResolution * 0.5 + aQuad * aRadius;
  vec2 ndc = (screen / uResolution) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
  vLocal = aQuad;
  vColor = aColor;
}
`;

const NODE_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vColor;
out vec4 outColor;

void main() {
  float d = length(vLocal);
  if (d > 1.0) discard;
  float core = smoothstep(0.62, 0.48, d);
  float glow = exp(-d * d * 4.2) * 0.42;
  float alpha = max(core, glow) * vColor.a;
  outColor = vec4(vColor.rgb, alpha);
}
`;

const LINE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aRelPos;
layout(location = 1) in vec4 aColor;

uniform vec2 uResolution;
uniform float uZoom;

out vec4 vColor;

void main() {
  vec2 screen = aRelPos * uZoom + uResolution * 0.5;
  vec2 ndc = (screen / uResolution) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
  vColor = aColor;
}
`;

const LINE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() {
  outColor = vColor;
}
`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to create WebGL shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || "shader compile error";
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error("Failed to create WebGL program");
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || "program link error";
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

export class WebGL2Scene {
  private gl: WebGL2RenderingContext;
  private nodeProg: WebGLProgram;
  private lineProg: WebGLProgram;

  private nodeVao: WebGLVertexArrayObject;
  private quadBuf: WebGLBuffer;
  private instBuf: WebGLBuffer;

  private lineVao: WebGLVertexArrayObject;
  private lineBuf: WebGLBuffer;

  private nodeResLoc: WebGLUniformLocation | null;
  private nodeZoomLoc: WebGLUniformLocation | null;

  private lineResLoc: WebGLUniformLocation | null;
  private lineZoomLoc: WebGLUniformLocation | null;

  private nodeData = new Float32Array(0);
  private lineData = new Float32Array(0);

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.nodeProg = linkProgram(gl, NODE_VS, NODE_FS);
    this.lineProg = linkProgram(gl, LINE_VS, LINE_FS);

    this.nodeResLoc = gl.getUniformLocation(this.nodeProg, "uResolution");
    this.nodeZoomLoc = gl.getUniformLocation(this.nodeProg, "uZoom");

    this.lineResLoc = gl.getUniformLocation(this.lineProg, "uResolution");
    this.lineZoomLoc = gl.getUniformLocation(this.lineProg, "uZoom");

    const nVao = gl.createVertexArray();
    const qBuf = gl.createBuffer();
    const iBuf = gl.createBuffer();
    const lVao = gl.createVertexArray();
    const lBuf = gl.createBuffer();
    if (!nVao || !qBuf || !iBuf || !lVao || !lBuf) {
      throw new Error("Failed to allocate WebGL2 buffers");
    }
    this.nodeVao = nVao;
    this.quadBuf = qBuf;
    this.instBuf = iBuf;
    this.lineVao = lVao;
    this.lineBuf = lBuf;

    gl.bindVertexArray(this.nodeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    const quadVerts = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    const stride = 7 * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 8);
    gl.vertexAttribDivisor(2, 1);

    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 12);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    const lStride = 6 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, lStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, lStride, 8);

    gl.bindVertexArray(null);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  public static create(canvas: HTMLCanvasElement): WebGL2Scene | null {
    try {
      const gl = canvas.getContext("webgl2", {
        alpha: true,
        antialias: true,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
      });
      if (!gl) return null;
      return new WebGL2Scene(gl);
    } catch {
      return null;
    }
  }

  public resize(pixelW: number, pixelH: number): void {
    this.gl.viewport(0, 0, pixelW, pixelH);
  }

  public render(
    logicalW: number,
    logicalH: number,
    camX: number,
    camY: number,
    zoom: number,
    lines: GlLineSegment[],
    nodes: GlNodeInstance[]
  ): void {
    const gl = this.gl;
    gl.clearColor(0.031, 0.039, 0.059, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (lines.length > 0) {
      const needed = lines.length * 12;
      if (this.lineData.length < needed) {
        this.lineData = new Float32Array(Math.max(needed, 2048));
      }
      let off = 0;
      for (let i = 0; i < lines.length; i++) {
        const seg = lines[i];
        // Float64 camera subtraction BEFORE Float32 vertex upload
        this.lineData[off++] = seg.x1 - camX;
        this.lineData[off++] = seg.y1 - camY;
        this.lineData[off++] = seg.r;
        this.lineData[off++] = seg.g;
        this.lineData[off++] = seg.b;
        this.lineData[off++] = seg.a;

        this.lineData[off++] = seg.x2 - camX;
        this.lineData[off++] = seg.y2 - camY;
        this.lineData[off++] = seg.r;
        this.lineData[off++] = seg.g;
        this.lineData[off++] = seg.b;
        this.lineData[off++] = seg.a;
      }

      gl.useProgram(this.lineProg);
      gl.uniform2f(this.lineResLoc, logicalW, logicalH);
      gl.uniform1f(this.lineZoomLoc, zoom);

      gl.bindVertexArray(this.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        this.lineData.subarray(0, lines.length * 12),
        gl.DYNAMIC_DRAW
      );
      gl.drawArrays(gl.LINES, 0, lines.length * 2);
    }

    if (nodes.length > 0) {
      const needed = nodes.length * 7;
      if (this.nodeData.length < needed) {
        this.nodeData = new Float32Array(Math.max(needed, 2048));
      }
      let off = 0;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        // Float64 camera subtraction BEFORE Float32 vertex upload
        this.nodeData[off++] = n.x - camX;
        this.nodeData[off++] = n.y - camY;
        this.nodeData[off++] = n.radius;
        this.nodeData[off++] = n.r;
        this.nodeData[off++] = n.g;
        this.nodeData[off++] = n.b;
        this.nodeData[off++] = n.a;
      }

      gl.useProgram(this.nodeProg);
      gl.uniform2f(this.nodeResLoc, logicalW, logicalH);
      gl.uniform1f(this.nodeZoomLoc, zoom);

      gl.bindVertexArray(this.nodeVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        this.nodeData.subarray(0, nodes.length * 7),
        gl.DYNAMIC_DRAW
      );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, nodes.length);
    }

    gl.bindVertexArray(null);
  }

  public dispose(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.quadBuf);
    gl.deleteBuffer(this.instBuf);
    gl.deleteBuffer(this.lineBuf);
    gl.deleteVertexArray(this.nodeVao);
    gl.deleteVertexArray(this.lineVao);
    gl.deleteProgram(this.nodeProg);
    gl.deleteProgram(this.lineProg);
    this.nodeData = new Float32Array(0);
    this.lineData = new Float32Array(0);
  }
}
