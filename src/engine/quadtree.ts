export interface QuadItem<T> {
  x: number;
  y: number;
  radius: number;
  data: T;
}

interface Bounds {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
}

export class Quadtree<T> {
  private bounds: Bounds;
  private capacity: number;
  private items: QuadItem<T>[] = [];
  private divided = false;
  private nw?: Quadtree<T>;
  private ne?: Quadtree<T>;
  private sw?: Quadtree<T>;
  private se?: Quadtree<T>;
  private depth: number;

  constructor(bounds: Bounds, capacity = 16, depth = 0) {
    this.bounds = bounds;
    this.capacity = capacity;
    this.depth = depth;
  }

  private containsPoint(b: Bounds, x: number, y: number): boolean {
    return (
      x >= b.x - b.halfW &&
      x <= b.x + b.halfW &&
      y >= b.y - b.halfH &&
      y <= b.y + b.halfH
    );
  }

  private intersectsBox(b: Bounds, q: Bounds): boolean {
    return !(
      q.x - q.halfW > b.x + b.halfW ||
      q.x + q.halfW < b.x - b.halfW ||
      q.y - q.halfH > b.y + b.halfH ||
      q.y + q.halfH < b.y - b.halfH
    );
  }

  private subdivide(): void {
    const { x, y, halfW, halfH } = this.bounds;
    const hw = halfW * 0.5;
    const hh = halfH * 0.5;
    const d = this.depth + 1;
    this.nw = new Quadtree({ x: x - hw, y: y - hh, halfW: hw, halfH: hh }, this.capacity, d);
    this.ne = new Quadtree({ x: x + hw, y: y - hh, halfW: hw, halfH: hh }, this.capacity, d);
    this.sw = new Quadtree({ x: x - hw, y: y + hh, halfW: hw, halfH: hh }, this.capacity, d);
    this.se = new Quadtree({ x: x + hw, y: y + hh, halfW: hw, halfH: hh }, this.capacity, d);
    this.divided = true;
  }

  public insert(item: QuadItem<T>): boolean {
    if (!this.containsPoint(this.bounds, item.x, item.y)) {
      return false;
    }
    if (this.items.length < this.capacity || this.depth >= 12) {
      this.items.push(item);
      return true;
    }
    if (!this.divided) {
      this.subdivide();
    }
    return (
      Boolean(this.nw?.insert(item)) ||
      Boolean(this.ne?.insert(item)) ||
      Boolean(this.sw?.insert(item)) ||
      Boolean(this.se?.insert(item))
    );
  }

  public queryRange(range: Bounds, out: QuadItem<T>[] = []): QuadItem<T>[] {
    if (!this.intersectsBox(this.bounds, range)) {
      return out;
    }
    for (const item of this.items) {
      if (this.containsPoint(range, item.x, item.y)) {
        out.push(item);
      }
    }
    if (this.divided) {
      this.nw?.queryRange(range, out);
      this.ne?.queryRange(range, out);
      this.sw?.queryRange(range, out);
      this.se?.queryRange(range, out);
    }
    return out;
  }

  public static build<T>(
    nodes: T[],
    getPos: (n: T) => { x: number; y: number; radius: number }
  ): Quadtree<T> {
    let minX = -500, maxX = 500, minY = -500, maxY = 500;
    for (const n of nodes) {
      const p = getPos(n);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const halfW = Math.max(400, (maxX - minX) * 0.5 + 120);
    const halfH = Math.max(400, (maxY - minY) * 0.5 + 120);
    const qt = new Quadtree<T>({ x: cx, y: cy, halfW, halfH });
    for (const n of nodes) {
      const p = getPos(n);
      qt.insert({ x: p.x, y: p.y, radius: p.radius, data: n });
    }
    return qt;
  }
}
