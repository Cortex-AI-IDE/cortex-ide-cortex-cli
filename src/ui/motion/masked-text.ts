import { OptimizedBuffer as Buffer, type OptimizedBuffer, RGBA, TargetChannel, TextRenderable } from "@opentui/core";

const TRANSPARENT = RGBA.fromValues(0, 0, 0, 0);
/** Marks the extra cells of a wide glyph; they take the head cell's strength. */
const CONTINUATION = 0xc0000000 | 0;

/**
 * Text drawn through a per-cell colour mask. The text is drawn into a scratch
 * buffer, each cell gets a strength from `shade`, and a colour matrix moves
 * the foreground toward the colour in `matrix` (column 4) by that strength.
 * Subclasses own the matrix colour and the shading; this class owns the
 * buffer. Ported from opencode's `masked-text.ts`.
 *
 * The U+1160 width padding (ui/text-width.ts) is drawn as ordinary invisible
 * cells, so it gets a strength like any other column and is never seen.
 */
export class MaskedTextRenderable extends TextRenderable {
  protected readonly matrix = new Float32Array(16);
  private scratch: OptimizedBuffer | undefined;
  private mask = new Float32Array(0);

  /** Matrix that replaces the foreground with `color` at strength 1. */
  protected setMatrixColor(color: RGBA): void {
    this.matrix[3] = color.r;
    this.matrix[7] = color.g;
    this.matrix[11] = color.b;
    this.matrix[15] = 1;
  }

  /**
   * Draw with a mask. `shade` gets the widest drawn column across rows (text
   * end, trailing blanks ignored) and returns a strength per column.
   */
  protected renderMasked(
    buffer: OptimizedBuffer,
    initialStrength: number,
    shade: (end: number) => (column: number) => number,
  ): void {
    if (!this.scratch) {
      this.scratch = Buffer.create(this.width, this.height, this._ctx.widthMethod, {
        owner: this._ctx.nativeScene,
        respectAlpha: true,
      });
    }
    if (this.scratch.width !== this.width || this.scratch.height !== this.height) {
      this.scratch.resize(this.width, this.height);
    }

    this.scratch.clear(TRANSPARENT);
    this.drawToBuffer(this.scratch, 0, 0);
    this.scratch.withBuffers((cells) => {
      const characters = cells.char;
      let end = 0;
      for (let row = 0; row < this.height; row++) {
        let column = this.width;
        while (column > 0) {
          const ch = characters[row * this.width + column - 1];
          if (ch !== 32 && ch !== 0) break;
          column--;
        }
        end = Math.max(end, column);
      }
      const intensity = shade(end);
      if (this.mask.length !== this.width * this.height * 3) this.mask = new Float32Array(this.width * this.height * 3);
      let strength = initialStrength;
      for (let cell = 0; cell < characters.length; cell++) {
        const column = cell % this.width;
        if ((characters[cell] & CONTINUATION) !== CONTINUATION) strength = intensity(column);
        this.mask[cell * 3] = column;
        this.mask[cell * 3 + 1] = Math.floor(cell / this.width);
        this.mask[cell * 3 + 2] = strength;
      }
    });
    this.scratch.colorMatrix(this.matrix, this.mask, 1, TargetChannel.FG);
    buffer.drawFrameBuffer(this.screenX, this.screenY, this.scratch);
  }

  /** Free the scratch buffer once an effect has finished; it is rebuilt if needed again. */
  protected releaseScratch(): void {
    this.scratch?.destroy();
    this.scratch = undefined;
  }

  protected override destroySelf(): void {
    this.releaseScratch();
    super.destroySelf();
  }

  /** True when the node has a drawable area. */
  protected get drawable(): boolean {
    return this.visible && !this.isDestroyed && Number.isFinite(this.width) && this.width > 0 && this.height > 0;
  }
}
