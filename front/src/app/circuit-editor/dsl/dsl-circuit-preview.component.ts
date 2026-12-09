import { CommonModule } from '@angular/common';
import { Component, ElementRef, Input, OnChanges, OnDestroy, SimpleChanges, ViewChild } from '@angular/core';
import { EdGate } from '../EdCircuit';
import {
  CircuitPreviewModel,
  PreviewGateOp,
  PreviewLoopBox,
  QuantumDslPreviewBuilder
} from './quantum-dsl.preview';

interface ColumnLayout {
  x: number;
  width: number;
  centerX: number;
}

@Component({
  selector: 'app-dsl-circuit-preview',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './dsl-circuit-preview.component.html',
  styleUrls: ['./dsl-circuit-preview.component.css']
})
export class DslCircuitPreviewComponent implements OnChanges, OnDestroy {
  @ViewChild('svgScrollContainer') svgScrollContainer?: ElementRef<HTMLDivElement>;

  @Input() expression: string = '';
  @Input() pythonCode: string = '';
  @Input() dbGates: EdGate[] = [];

  public previewQubits: number = 4;
  public readonly qubitOptions: number[] = [2, 3, 4, 5];
  public isExpanded: boolean = true;

  public zoomLevel: number = 1;
  public readonly MIN_ZOOM: number = 0.4;
  public readonly MAX_ZOOM: number = 2.0;
  public readonly ZOOM_STEP: number = 0.2;

  public model: CircuitPreviewModel = {
    qubits: 4,
    columns: 0,
    ops: [],
    loops: [],
    measuredFromCol: {},
    paramSummary: ['n = 4'],
    isEmpty: true
  };

  public hasTransientError: boolean = false;
  public columnLayouts: ColumnLayout[] = [];
  public svgWidth: number = 360;
  public svgHeight: number = 220;
  public wireIndices: number[] = [0, 1, 2, 3];

  public readonly LEFT_PAD = 64;
  public readonly RIGHT_PAD = 28;
  public readonly TOP_PAD = 30;
  public readonly BOTTOM_PAD = 18;
  public readonly ROW_H = 46;
  public readonly TILE_SIZE = 34;

  private readonly builder = new QuantumDslPreviewBuilder();
  private lastValidModel: CircuitPreviewModel | null = null;
  private lastKey: string = '';
  private scrollTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnChanges(_changes: SimpleChanges): void {
    const gatesSig = (this.dbGates || []).map(g => `${g?.name || ''}:${g?.code?.length || 0}`).join(',');
    const key = `${this.expression || ''}||${this.pythonCode || ''}||${this.previewQubits}||${gatesSig}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.rebuild();
  }

  ngOnDestroy(): void {
    if (this.scrollTimer !== null) {
      clearTimeout(this.scrollTimer);
      this.scrollTimer = null;
    }
  }

  public trackById(_index: number, item: { id: string }): string {
    return item.id;
  }

  public trackByValue(_index: number, value: number): number {
    return value;
  }

  public setPreviewQubits(q: number): void {
    if (this.previewQubits === q) return;
    this.previewQubits = q;
    this.lastKey = '';
    this.rebuild();
  }

  public toggleExpanded(): void {
    this.isExpanded = !this.isExpanded;
  }

  public zoomIn(): void {
    this.zoomLevel = Math.min(this.MAX_ZOOM, Math.round((this.zoomLevel + this.ZOOM_STEP) * 100) / 100);
  }

  public zoomOut(): void {
    this.zoomLevel = Math.max(this.MIN_ZOOM, Math.round((this.zoomLevel - this.ZOOM_STEP) * 100) / 100);
  }

  public resetZoom(): void {
    this.zoomLevel = 1;
  }

  public get zoomPercent(): number {
    return Math.round(this.zoomLevel * 100);
  }

  public get scaledSvgWidth(): number {
    return Math.round(this.svgWidth * this.zoomLevel);
  }

  public get scaledSvgHeight(): number {
    return Math.round(this.svgHeight * this.zoomLevel);
  }

  private rebuild(): void {
    const prevColumns = this.lastValidModel?.columns ?? 0;
    const prevOpsCount = this.lastValidModel?.ops.length ?? 0;
    const built = this.builder.buildPreview(
      this.expression,
      this.pythonCode,
      this.previewQubits,
      this.dbGates || []
    );

    let grew = false;
    if (built.error) {
      this.hasTransientError = true;
      // Preserve the last valid visual circuit while the user is mid-typing (no jarring flicker)
      if (this.lastValidModel && !this.lastValidModel.isEmpty) {
        this.model = this.lastValidModel;
      } else {
        this.model = built;
      }
    } else {
      this.hasTransientError = false;
      this.model = built;
      if (!built.isEmpty) {
        grew = built.columns > prevColumns || built.ops.length > prevOpsCount;
        this.lastValidModel = built;
      } else if (!this.expression?.trim() && !this.pythonCode?.trim()) {
        this.lastValidModel = null;
      }
    }

    this.computeGeometry();

    if (grew) {
      this.scrollToEnd();
    }
  }

  private scrollToEnd(): void {
    if (this.scrollTimer !== null) {
      clearTimeout(this.scrollTimer);
    }
    this.scrollTimer = setTimeout(() => {
      this.scrollTimer = null;
      const el = this.svgScrollContainer?.nativeElement;
      if (el && el.scrollWidth > el.clientWidth) {
        el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
      }
    }, 0);
  }

  private computeGeometry(): void {
    const n = this.model.qubits;
    this.wireIndices = Array.from({ length: n }, (_, i) => i);

    const cols = Math.max(this.model.columns, 0);
    const layouts: ColumnLayout[] = [];
    let cursorX = this.LEFT_PAD + 14;

    for (let c = 0; c < cols; c++) {
      const colOps = this.model.ops.filter(o => o.col === c);
      let colW = 58;
      for (const op of colOps) {
        if (op.kind === 'block') {
          const textLen = Math.max(op.label.length, (op.subtitle || '').length);
          colW = Math.max(colW, Math.min(132, Math.max(74, textLen * 8 + 26)));
        } else if (op.kind === 'controlled' && op.targetStyle === 'phase') {
          colW = Math.max(colW, Math.max(62, op.label.length * 7.5 + 22));
        } else if (op.kind === 'single' && op.label.length > 3) {
          colW = Math.max(colW, Math.min(92, op.label.length * 8 + 24));
        }
      }
      layouts.push({ x: cursorX, width: colW, centerX: cursorX + colW / 2 });
      cursorX += colW + 10;
    }

    this.columnLayouts = layouts;
    const minWidth = 340;
    this.svgWidth = Math.max(minWidth, cursorX + this.RIGHT_PAD);
    this.svgHeight = this.TOP_PAD + Math.max(1, n - 1) * this.ROW_H + this.BOTTOM_PAD + 24;
  }

  public wireY(wire: number): number {
    return this.TOP_PAD + 12 + wire * this.ROW_H;
  }

  public colCenterX(col: number): number {
    return this.columnLayouts[col]?.centerX ?? (this.LEFT_PAD + 40 + col * 64);
  }

  public colWidth(col: number): number {
    return this.columnLayouts[col]?.width ?? 58;
  }

  public isMeasuredWire(wire: number): boolean {
    return this.model.measuredFromCol[wire] !== undefined;
  }

  public measureStartX(wire: number): number {
    const col = this.model.measuredFromCol[wire];
    if (col === undefined) return this.svgWidth - this.RIGHT_PAD;
    return this.colCenterX(col);
  }

  public singleTileWidth(op: PreviewGateOp): number {
    if (op.label.length <= 2) return this.TILE_SIZE;
    return Math.min(72, Math.max(this.TILE_SIZE, op.label.length * 8.5 + 14));
  }

  public blockWidth(op: PreviewGateOp): number {
    return Math.max(54, this.colWidth(op.col) - 10);
  }

  public isContiguousWires(wires: number[]): boolean {
    if (wires.length <= 1) return true;
    for (let i = 1; i < wires.length; i++) {
      if (wires[i] !== wires[i - 1] + 1) return false;
    }
    return true;
  }

  public getWireRuns(wires: number[]): Array<{ start: number; end: number }> {
    if (wires.length === 0) return [];
    const sorted = [...wires].sort((a, b) => a - b);
    const runs: Array<{ start: number; end: number }> = [];
    let start = sorted[0];
    let prev = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] === prev + 1) {
        prev = sorted[i];
      } else {
        runs.push({ start, end: prev });
        start = sorted[i];
        prev = sorted[i];
      }
    }
    runs.push({ start, end: prev });
    return runs;
  }

  public minWire(wires: number[]): number {
    return wires.length > 0 ? wires[0] : 0;
  }

  public maxWire(wires: number[]): number {
    return wires.length > 0 ? wires[wires.length - 1] : 0;
  }

  public loopBoxX(loop: PreviewLoopBox): number {
    const first = this.columnLayouts[loop.startCol];
    const pad = 6 + loop.depth * 3;
    return (first ? first.x : this.LEFT_PAD + 10) - pad;
  }

  public loopBoxWidth(loop: PreviewLoopBox): number {
    const first = this.columnLayouts[loop.startCol];
    const last = this.columnLayouts[loop.endCol];
    if (!first || !last) return 60;
    const pad = 6 + loop.depth * 3;
    return (last.x + last.width) - first.x + pad * 2;
  }

  public loopBoxY(loop: PreviewLoopBox): number {
    return this.wireY(loop.minWire) - 22 - loop.depth * 4;
  }

  public loopBoxHeight(loop: PreviewLoopBox): number {
    return (this.wireY(loop.maxWire) - this.wireY(loop.minWire)) + 44 + loop.depth * 8;
  }

  public loopBadgeWidth(loop: PreviewLoopBox): number {
    return Math.max(36, loop.countLabel.length * 7.5 + 14);
  }

  public phaseBoxWidth(label: string): number {
    return Math.max(36, Math.min(72, label.length * 7.5 + 14));
  }

  public truncateLabel(label: string, maxChars: number = 12): string {
    if (!label) return '';
    return label.length > maxChars ? label.slice(0, maxChars - 1) + '…' : label;
  }
}
