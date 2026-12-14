import { Component, ElementRef, HostListener, ViewChild } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { shareReplay } from 'rxjs/operators';
import { EdCircuit, EdGate, EdQubit } from './EdCircuit';
import * as jsonData from '../../assets/factorize667.json';
import { ManagerService } from '../manager.service';
import { CodeTemplate } from '../templates/CodeTemplate';
import { QubitsConfiguration } from '../qubits-configuration/QubitConfiguration';
import { QiskitService } from '../qiskit.service';
import { QubitsConfigurationService } from '../qubits-configuration.service';
import { EdCircuitsService } from '../ed-circuits.service';

import { Backend } from '../deterministic/Backend';
import { TranspileService } from '../transpile.service';
import { ProjectService } from '../project.service';
import { QuantumDslService, DslGateTemplate } from './dsl/quantum-dsl.service';
import { RESERVED_QUBITS_VAR } from './dsl/quantum-dsl.engine';
import { GateParamSpec } from './dsl/quantum-dsl.model';
import { QuantumDslParser } from './dsl/quantum-dsl.parser';

interface QProgramExpression { name: string; expr: string; description: string; type: string; }
interface QProgram { id: string; qubits: number; expressions: QProgramExpression[]; shots: number; generator: any; qcodes: { platform: string, code: string }[]; qCircuit: any; }
interface ProjectListItem { id: string; name: string; type: string; }
interface StoredProject { id: string; name: string; qProgram: any; projectNotes: any[]; }
interface FinalPayload { circuit: any; user: { id: string }; }
interface CircuitGate { id: string; name: string; column: number; qubits: number[]; parentQubit: number; transactionId: string; dslParams?: any; isGeneric?: boolean; }

@Component({
  selector: 'app-circuit-editor',
  templateUrl: './circuit-editor.component.html',
  styleUrls: ['./circuit-editor.component.css'],
})
export class CircuitEditorComponent {

  // Context menu for gates already placed on the circuit grid
  placedGateContextMenu: {
    visible: boolean;
    x: number;
    y: number;
    qubit: number;
    column: number;
    gateName: string;
    qubitsLabel: string;
    canEdit: boolean;
  } = {
      visible: false,
      x: 0,
      y: 0,
      qubit: -1,
      column: -1,
      gateName: '',
      qubitsLabel: '',
      canEdit: false
    };

  editingPlacedGateContext: {
    transactionId: string;
    column: number;
    oldQubits: number[];
    originalGate: EdGate;
  } | null = null;
  private transactionSeq: number = 0;

  movingPlacedGateContext: {
    mode: 'move' | 'duplicate';
    transactionId: string;
    sourceColumn: number;
    oldQubits: number[];
    relativeOffsets: number[];
    gateName: string;
    gateTemplate: EdGate;
  } | null = null;

  moveHoverPreview: {
    column: number;
    startQubit: number;
    targetQubits: number[];
    conflictingQubits: number[];
    valid: boolean;
  } | null = null;
  moveErrorMessage: string = '';
  moveErrorShake: boolean = false;
  private moveErrorShakeTimer: any = null;
  dslPlacementError: string = '';
  dslDeleteError: string = '';

  reassigningPlacedGateContext: {
    transactionId: string;
    sourceColumn: number;
    oldQubits: number[];
    gateTemplate: EdGate;
    previousSelectedGate?: EdGate;
  } | null = null;
  qubitSelectionNotice: string = '';

  creatingNewGate: boolean = false;
  selectedGate?: EdGate;
  code?: string;
  error?: any

  selectedCircuitName: string | null = null
  circuit?: EdCircuit
  circuitNames: string[] = []

  selectedQubitsConfigurationName: string | null = null
  qubitsConfiguration?: QubitsConfiguration
  existingConfigurationNames: string[] = []

  f667: any = jsonData

  Math: any = Math

  customizedGates: EdGate[] = [];

  basicGates: EdGate[] = [];
  basicGatesModal: boolean = false;
  basicGateSearchQuery: string = '';

  dslGenericGates: EdGate[] = [];

  // Temporal gates (stored exclusively in localStorage, not in database)
  temporalGates: EdGate[] = [];

  // Show/hide state of the gate palette sections (persisted in localStorage)
  collapsedGateSections: { [key: string]: boolean } = (() => {
    try { return JSON.parse(localStorage.getItem('collapsedGateSections') || '{}'); } catch { return {}; }
  })();

  toggleGateSection(key: string): void {
    this.collapsedGateSections[key] = !this.collapsedGateSections[key];
    localStorage.setItem('collapsedGateSections', JSON.stringify(this.collapsedGateSections));
  }

  // ---- Gate author (stored as createdBy; remembered in localStorage) ----
  static readonly GATE_AUTHOR_KEY = 'gateAuthor';
  gateAuthor: string = localStorage.getItem(CircuitEditorComponent.GATE_AUTHOR_KEY)
    || localStorage.getItem('userEmail') || '';
  /** Author of the generic gate being edited; the backend keeps it, so the field is read-only. */
  dslEditingCreator: string | null = null;

  onGateAuthorChange(value: string): void {
    this.gateAuthor = value;
    const clean = (value || '').trim();
    if (clean) {
      localStorage.setItem(CircuitEditorComponent.GATE_AUTHOR_KEY, clean);
    } else {
      localStorage.removeItem(CircuitEditorComponent.GATE_AUTHOR_KEY);
    }
  }

  // ---- Gate palette search and creator filter ----
  /** Free text matched against gate name and description (all sections). */
  paletteSearch: string = '';
  /** '' = all creators, '__mine__' = current user, '__none__' = unknown creator, otherwise an email. */
  paletteCreatorFilter: string = '';

  /** Distinct creators of the user-created gates (concrete and generic), sorted. */
  get paletteCreators(): string[] {
    return this.distinctCreators([...this.userOnlyCustomizedGates, ...this.dslGenericGates]);
  }

  get isPaletteFiltered(): boolean {
    return !!this.paletteSearch.trim() || !!this.paletteCreatorFilter;
  }

  clearPaletteFilters(): void {
    this.paletteSearch = '';
    this.paletteCreatorFilter = '';
  }

  private matchesPaletteSearch(g: EdGate): boolean {
    const q = this.paletteSearch.trim().toLowerCase();
    if (!q) return true;
    return (g.name || '').toLowerCase().includes(q)
      || (g.description || '').toLowerCase().includes(q)
      || (g.createdBy || '').toLowerCase().includes(q);
  }

  /** The creator filter only applies to user-created gates; built-in basic gates and local temporal gates have no creator. */
  private matchesPaletteCreator(g: EdGate): boolean {
    return this.matchesCreatorFilter(g, this.paletteCreatorFilter);
  }

  /** Same filter values as the palette: '' all, '__mine__', '__none__' or an email. */
  private matchesCreatorFilter(g: EdGate, f: string): boolean {
    if (!f) return true;
    const creator = (g.createdBy || '').toLowerCase();
    if (f === '__mine__') {
      const mine = [this.userEmail, this.gateAuthor].map(x => (x || '').trim().toLowerCase()).filter(Boolean);
      return mine.includes(creator);
    }
    if (f === '__none__') return !creator;
    return creator === f.toLowerCase();
  }

  get paletteUserGates(): EdGate[] {
    return this.userOnlyCustomizedGates.filter(g => this.matchesPaletteSearch(g) && this.matchesPaletteCreator(g));
  }

  get paletteBasicGates(): EdGate[] {
    return this.basicGates.filter(g => this.matchesPaletteSearch(g));
  }

  get paletteGenericGates(): EdGate[] {
    return this.dslGenericGates.filter(g => this.matchesPaletteSearch(g) && this.matchesPaletteCreator(g));
  }

  get paletteTemporalGates(): EdGate[] {
    return this.temporalGates.filter(g => this.matchesPaletteSearch(g));
  }

  // ---- Creator filter in the "Manage gates" dialogs ----
  manageUserGatesCreatorFilter: string = '';
  manageGenericGatesCreatorFilter: string = '';

  get userGatesCreators(): string[] {
    return this.distinctCreators(this.userOnlyCustomizedGates);
  }

  get genericGatesCreators(): string[] {
    return this.distinctCreators(this.dslGenericGates);
  }

  get manageUserGatesList(): EdGate[] {
    return this.userOnlyCustomizedGates.filter(g => this.matchesCreatorFilter(g, this.manageUserGatesCreatorFilter));
  }

  get manageGenericGatesList(): EdGate[] {
    return this.dslGenericGates.filter(g => this.matchesCreatorFilter(g, this.manageGenericGatesCreatorFilter));
  }

  private distinctCreators(gates: EdGate[]): string[] {
    const set = new Set<string>();
    for (const g of gates) {
      if (g.createdBy) set.add(g.createdBy);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  gateTooltip(g: EdGate): string {
    const base = g.description || g.name || '';
    return g.createdBy ? `${base}\nCreated by: ${g.createdBy}` : base;
  }

  // ---- Gate palette view mode: 'buttons' (default) or 'tree' ----
  gatePaletteView: 'buttons' | 'tree' =
    localStorage.getItem('gatePaletteView') === 'tree' ? 'tree' : 'buttons';

  /** When true (default), tree view nests sub-gates inside their parent trees instead of repeating them at top level. */
  treeRootsOnly: boolean = localStorage.getItem('gateTreeRootsOnly') !== 'false';

  /** Expanded tree nodes, keyed by their path (e.g. "generic/Grover/Oracle"). */
  expandedTreeNodes = new Set<string>();

  private gateChildrenCache = new Map<string, string[]>();

  setGatePaletteView(view: 'buttons' | 'tree'): void {
    this.gatePaletteView = view;
    localStorage.setItem('gatePaletteView', view);
  }

  toggleTreeRootsOnly(): void {
    this.treeRootsOnly = !this.treeRootsOnly;
    localStorage.setItem('gateTreeRootsOnly', String(this.treeRootsOnly));
  }

  isTreeNodeExpanded(path: string): boolean {
    return this.expandedTreeNodes.has(path);
  }

  toggleTreeNode(path: string, event?: Event): void {
    event?.stopPropagation();
    if (this.expandedTreeNodes.has(path)) {
      this.expandedTreeNodes.delete(path);
    } else {
      this.expandedTreeNodes.add(path);
    }
  }

  expandAllTreeNodes(): void {
    const sections: { prefix: string; gates: EdGate[] }[] = [
      { prefix: 'user', gates: this.paletteUserGates },
      { prefix: 'basic', gates: this.paletteBasicGates },
      { prefix: 'generic', gates: this.paletteGenericGates },
      { prefix: 'temporal', gates: this.paletteTemporalGates }
    ];
    const expandRecursive = (gate: EdGate, path: string, ancestors: string[]): void => {
      if (!this.hasGateTreeChildren(gate)) return;
      this.expandedTreeNodes.add(path);
      for (const child of this.getGateTreeChildren(gate, ancestors)) {
        if (child.gate && !child.cyclic && this.hasGateTreeChildren(child.gate)) {
          expandRecursive(child.gate, `${path}/${child.name}`, [...ancestors, child.name]);
        }
      }
    };
    for (const section of sections) {
      for (const root of this.getTreeSectionRoots(section.gates)) {
        const rootName = root.name || '';
        expandRecursive(root, `${section.prefix}/${rootName}`, [rootName]);
      }
    }
  }

  collapseAllTreeNodes(): void {
    this.expandedTreeNodes.clear();
  }

  get hasExpandedTreeNodes(): boolean {
    return this.expandedTreeNodes.size > 0;
  }

  /** Names of the gates invoked in a gate's DSL expression, in order of first appearance. */
  private getGateChildNames(gate: EdGate): string[] {
    const expr = (gate.dslExpression || '').trim();
    if (!expr) return [];
    const cacheKey = (gate.name || '') + '\u0000' + expr;
    const cached = this.gateChildrenCache.get(cacheKey);
    if (cached) return cached;

    const names: string[] = [];
    const visit = (node: any): void => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (node.type === 'CALL' && typeof node.name === 'string' && node.name !== 'I' && !names.includes(node.name)) {
        names.push(node.name);
      }
      Object.values(node).forEach(visit);
    };
    try {
      visit(new QuantumDslParser(expr).parse());
    } catch {
      // Unparseable expression: show the gate as a leaf
    }
    this.gateChildrenCache.set(cacheKey, names);
    return names;
  }

  getGateChildCount(gate: EdGate): number {
    return this.getGateChildNames(gate).length;
  }

  getGateTreeKind(gate?: EdGate): 'composite' | 'code' | 'basic' | 'user' | 'temporal' | 'missing' {
    if (!gate) return 'missing';
    if ((gate as any).isTemporal) return 'temporal';
    if (gate.isBasicGate) return 'basic';
    if (this.hasGateTreeChildren(gate)) return 'composite';
    if (this.isGenericDslGate(gate)) return 'code';
    return 'user';
  }

  private partitionTreeSection(gates: EdGate[]): { roots: EdGate[]; leaves: EdGate[] } {
    const composites: EdGate[] = [];
    const leaves: EdGate[] = [];
    for (const g of gates) {
      if (this.hasGateTreeChildren(g)) {
        composites.push(g);
      } else {
        leaves.push(g);
      }
    }
    if (!this.treeRootsOnly || this.isPaletteFiltered || composites.length === 0) {
      return { roots: composites, leaves };
    }

    const referencedByOther = new Set<string>();
    const byName = new Map<string, EdGate>();
    for (const g of composites) {
      const parentKey = (g.name || '').toLowerCase();
      byName.set(parentKey, g);
      for (const childName of this.getGateChildNames(g)) {
        const childKey = childName.toLowerCase();
        if (childKey !== parentKey) {
          referencedByOther.add(childKey);
        }
      }
    }

    const roots = composites.filter(g => !referencedByOther.has((g.name || '').toLowerCase()));

    // Ensure composite gates trapped in a mutual cycle still appear as roots
    const reachable = new Set<string>();
    const queue = [...roots];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const key = (curr.name || '').toLowerCase();
      if (reachable.has(key)) continue;
      reachable.add(key);
      for (const childName of this.getGateChildNames(curr)) {
        const next = byName.get(childName.toLowerCase());
        if (next && !reachable.has(childName.toLowerCase())) {
          queue.push(next);
        }
      }
    }
    for (const g of composites) {
      if (!reachable.has((g.name || '').toLowerCase())) {
        roots.push(g);
      }
    }

    const standaloneLeaves = leaves.filter(g => !referencedByOther.has((g.name || '').toLowerCase()));
    return { roots, leaves: standaloneLeaves };
  }

  getTreeSectionRoots(gates: EdGate[]): EdGate[] {
    return this.partitionTreeSection(gates).roots;
  }

  getTreeSectionLeaves(gates: EdGate[]): EdGate[] {
    return this.partitionTreeSection(gates).leaves;
  }

  private findPaletteGateByName(name: string): EdGate | undefined {
    const clean = (name || '').toLowerCase();
    const all = [...this.getAllDbGates(), ...(this.temporalGates || [])];
    return all.find(g => (g.name || '').toLowerCase() === clean);
  }

  /**
   * Sub-gates of a gate in the tree. `ancestors` holds the names on the path so that
   * recursive definitions do not expand forever.
   */
  getGateTreeChildren(gate: EdGate, ancestors: string[]): { name: string; gate?: EdGate; cyclic: boolean }[] {
    return this.getGateChildNames(gate).map(name => {
      const child = this.findPaletteGateByName(name);
      const cyclic = ancestors.some(a => a.toLowerCase() === name.toLowerCase());
      return { name, gate: child, cyclic };
    });
  }

  hasGateTreeChildren(gate: EdGate): boolean {
    return this.getGateChildNames(gate).length > 0;
  }

  /** Selects a gate from the tree using the same behaviour as its palette button. */
  selectPaletteGate(gate: EdGate): void {
    if ((gate as any).isTemporal) {
      this.selectTemporalGate(gate);
    } else if (gate.isBasicGate) {
      this.selectBasicGate(gate);
    } else if (this.isGenericDslGate(gate)) {
      this.selectDslGenericGate(gate);
    } else {
      this.selectGate(gate);
    }
  }
  saveAsTemporalGate: boolean = false;
  temporalGateName: string = '';
  temporalGatesModal: boolean = false;
  showEditTemporalGateModal: boolean = false;
  editingTemporalGate: EdGate | null = null;
  editingTemporalGateName: string = '';
  editingTemporalGateQubits: number = 1;
  editingTemporalParamSpecs: GateParamSpec[] = [];
  editingTemporalParamValues: Record<string, any> = {};
  temporalGateToDelete: EdGate | null = null;
  showDeleteTemporalGateModal: boolean = false;
  showDeleteAllTemporalModal: boolean = false;

  get userOnlyCustomizedGates(): EdGate[] {
    return this.customizedGates.filter(g => !this.isGenericDslGate(g) && !(g as any).isTemporal);
  }

  isGenericDslGate(gate: any): boolean {
    if (!gate) return false;
    return Boolean(gate.isGeneric || gate.generic || gate.isDslGeneric);
  }

  mensajeTemporal: string = '';
  mensajeTemporal2: string = '';
  searchQuery: string = "";
  modalCodigo: boolean = false;
  mostrarModalCrear: boolean = false;
  gatesModal: boolean = false;
  showDeleteModal: boolean = false;
  deleteIndex: number = 0;
  gateToDelete?: EdGate;
  modalCodigoGate: boolean = false;
  modalTranspile: boolean = false;
  mostrarInstEjecucion = false;
  isEditingCode: boolean = false;

  circuitName: string = '';
  transpiledCode: string = '';
  availableBackends: Backend[] = [];
  selectedBackends: Backend[] = [];

  gateRegistry: CircuitGate[] = [];

  showPlacementChoiceModal: boolean = false;
  currentStartQubit: number | null = null;
  currentColumn: number | null = null;
  qubitsConsecutivos: boolean = false;
  mostrarEjecucionRemote = false;
  mostrarDownloadModal = false;
  mostrarDownloadModalGate = false;

  projectList: ProjectListItem[] = [];
  selectedProjectId: string = '';

  mostrarModalGuardarProyecto: boolean = false;
  saveError: string = '';

  userEmail: string = localStorage.getItem('userEmail') || '';

  EDITOR_GENERATOR_FQCN = 'EDITOR';
  REQUIRED_GENERATOR_TYPE = this.EDITOR_GENERATOR_FQCN;

  responseReceived?: any
  mostrarNotasModal: boolean = false;
  nombreComponente: string = 'Editor';
  tipoLocal: string = 'quco_editor';

  storedNotesStr = localStorage.getItem('project_notes');

  isCircuitModified: boolean = false;
  private lastSavedCircuitState: string = '';

  showDeleteProjectModal: boolean = false;
  showApplyChangesModal: boolean = false;
  showHelp: boolean = false;

  // Quantum DSL Properties
  mostrarModalDsl: boolean = false;
  dslGatesModal: boolean = false;
  showDeleteDslGateModal: boolean = false;
  dslGateToDelete?: EdGate;
  isSyncingDsl: boolean = false;
  dslGateTemplates: DslGateTemplate[] = [];
  selectedDslTemplateId: string = '';
  newDslGateName: string = '';
  newDslGateDesc: string = '';
  @ViewChild('dslExprInput') dslExprInput?: ElementRef<HTMLTextAreaElement>;
  private dslCursorStart: number | null = null;
  private dslCursorEnd: number | null = null;

  newDslGateExpression: string = '';
  newDslGateCode: string = '';
  dslCompileError: string = '';
  selectedGenericGateForPlacement?: EdGate;
  dslHelpActiveTab: 'overview' | 'template' | 'dsl' | 'code' | 'metadata' = 'overview';
  dslEditorTab: 'dsl' | 'code' = 'dsl';
  dslPaletteCategory: 'common' | 'control' | 'basic' | 'blocks' = 'common';
  dslBasicSubCategory: 'all' | 'half' | 'quarter' | 'eighth' | 'controlled' | 'rotations' | 'library' | 'measurement' = 'all';
  showDslCodePreview: boolean = false;
  dslCommonFilterMode: 'most_used' | 'recent' = 'most_used';
  dslTokenUsageList: Array<{
    token: string;
    label: string;
    category: 'control' | 'basic' | 'block';
    count: number;
    lastUsed: number;
  }> = [];

  // Parámetros dinámicos para colocar puertas genéricas/básicas en la cuadrícula
  showDslPlacementModal: boolean = false;
  selectedDslGenericType: string = '';
  dslPlacementName: string = '';
  dslPlacementQubits: number = 4;
  placementParamSpecs: GateParamSpec[] = [];
  placementParamValues: Record<string, any> = {};

  private readonly LOCAL_STORAGE_KEYS = {
    CIRCUIT: 'circuitEditorCircuit',
    QUBITS_CONFIG_NAME: 'circuitEditorQubitsConfigName',
    GATE_REGISTRY: 'circuitEditorGateRegistry',
    SELECTED_TEMPLATE_FILENAME: 'circuitEditorTemplateFileName',
    CUSTOM_GENERIC_GATES: 'circuitEditorCustomGenericGates',
    TEMPORAL_GATES: 'circuitEditorTemporalGates'
  };

  constructor(public manager: ManagerService, private qiskitService: QiskitService, private qubitsConfigurationService: QubitsConfigurationService,
    private circuitsService: EdCircuitsService, public transpileService: TranspileService, private projectService: ProjectService,
    public dslService: QuantumDslService) {
    this.loadGatesFromDatabase();

    this.qubitsConfigurationService.getQubitConfigurationNames().subscribe(
      qubitsConfiguration => {
        this.existingConfigurationNames = qubitsConfiguration
      });

    this.circuitsService.getCircuitNames().subscribe(
      circuits => {
        this.circuitNames = circuits
      });
  }

  loadGatesFromDatabase() {
    this.qiskitService.getCustomizedGates().subscribe(
      gates => {
        this.basicGates = [];
        this.dslGenericGates = [];
        this.customizedGates = [];

        for (let i = 0; i < gates.length; i++) {
          const g = gates[i];
          const rawName = g.name || '';
          if (!rawName) continue;

          const gateType = (g.type || '').toLowerCase();
          const isBasic = gateType === 'genericbasic' || gateType === 'basic';

          const edGate = new EdGate(rawName, g.qubits);
          edGate.description = g.description || '';
          edGate.code = g.code || '';
          const dbExpr = (g.dslExpression || g.dsl_expression || '').trim().replace(/⊗/g, '&');
          if (dbExpr) {
            edGate.dslExpression = dbExpr;
          }
          edGate.isGeneric = Boolean(g.isGeneric ?? g.generic ?? g.isDslGeneric ?? false);
          (edGate as any).isFunction = g.function ?? g.isFunction;
          edGate.type = g.type || (isBasic ? 'genericBasic' : (edGate.isGeneric ? 'generic' : 'custom'));
          edGate.createdBy = g.createdBy || undefined;

          if (isBasic) {
            edGate.isGeneric = true;
            edGate.isDslGeneric = true;
            edGate.dslType = rawName;
            edGate.isBasicGate = true;
            edGate.type = 'genericBasic';
            this.basicGates.push(edGate);
          } else if (gateType === 'generic' || this.isGenericDslGate(edGate)) {
            edGate.isGeneric = true;
            edGate.isDslGeneric = true;
            edGate.dslType = rawName;
            edGate.type = 'generic';
            this.dslGenericGates.push(edGate);
          } else {
            edGate.type = 'custom';
            this.customizedGates.push(edGate);
          }
        }

        // Ordenar basicGates por número de cúbits y alfabéticamente (sin listas hardcodeadas)
        this.basicGates.sort((a, b) => {
          const qDiff = (a.qubits || 1) - (b.qubits || 1);
          if (qDiff !== 0) return qDiff;
          return (a.name || '').localeCompare(b.name || '');
        });

        // Ordenar dslGenericGates alfabéticamente
        this.dslGenericGates.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        this.invalidateDbGatesCache();

        // Hidratar las expresiones DSL de las puertas genéricas mediante el backend tp3
        this.hydrateGenericGateDslExpressions();
        if (!this.dslTokenUsageList || this.dslTokenUsageList.length <= 2) {
          this.initDefaultDslTokenUsage();
        }
      },
      error => {
        this.error = error?.error?.message || error?.message || 'Error loading gates from database';
      }
    );
  }

  private cachedAllDbGates: EdGate[] = [];
  private cachedDbGatesVersion: number = -1;
  private dbGatesVersion: number = 0;

  private invalidateDbGatesCache(): void {
    this.dbGatesVersion++;
  }

  public getAllDbGates(): EdGate[] {
    if (this.cachedDbGatesVersion !== this.dbGatesVersion) {
      this.cachedAllDbGates = [
        ...(this.basicGates || []),
        ...(this.dslGenericGates || []),
        ...(this.customizedGates || [])
      ];
      this.cachedDbGatesVersion = this.dbGatesVersion;
    }
    return this.cachedAllDbGates;
  }

  private readonly DSL_EXPRESSIONS_STORAGE_KEY = 'quco_dsl_gate_expressions';

  private loadStoredDslExpressions(): Record<string, string> {
    try {
      const raw = localStorage.getItem(this.DSL_EXPRESSIONS_STORAGE_KEY);
      if (!raw) return {};
      const parsed: Record<string, string> = JSON.parse(raw) || {};
      let migrated = false;
      for (const key of Object.keys(parsed)) {
        if (typeof parsed[key] === 'string' && parsed[key].includes('⊗')) {
          parsed[key] = parsed[key].replace(/⊗/g, '&');
          migrated = true;
        }
      }
      if (migrated) {
        localStorage.setItem(this.DSL_EXPRESSIONS_STORAGE_KEY, JSON.stringify(parsed));
      }
      return parsed;
    } catch {
      return {};
    }
  }

  private saveStoredDslExpression(gateName: string, expression: string): void {
    if (!gateName) return;
    try {
      const map = this.loadStoredDslExpressions();
      if (expression && expression.trim()) {
        map[gateName] = expression.trim();
      } else {
        delete map[gateName];
      }
      localStorage.setItem(this.DSL_EXPRESSIONS_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignore storage quota errors
    }
  }

  get userDslTemplates(): DslGateTemplate[] {
    return (this.dslGateTemplates || []).filter(t => t.group === 'user');
  }

  get starterDslTemplates(): DslGateTemplate[] {
    return (this.dslGateTemplates || []).filter(t => t.group === 'starter');
  }

  hydrateGenericGateDslExpressions() {
    if (!this.dslGenericGates || this.dslGenericGates.length === 0) return;
    const allDbGates = this.getAllDbGates();
    const storedMap = this.loadStoredDslExpressions();
    for (const dg of this.dslGenericGates) {
      // The expression stored in the database wins over the local cache and decompilation
      const dbExpr = (dg.dslExpression || '').trim().replace(/⊗/g, '&');
      if (dbExpr) {
        dg.dslExpression = dbExpr;
        continue;
      }
      const stored = dg.name ? storedMap[dg.name] : '';
      if (stored && stored.trim()) {
        dg.dslExpression = stored.trim().replace(/⊗/g, '&');
      } else if (dg.code) {
        const decomp = this.dslService.decompilePythonToDsl(dg.code, allDbGates);
        if (decomp.expression) {
          dg.dslExpression = decomp.expression;
        }
      }
    }
    this.refreshDslTemplates();
  }

  refreshDslTemplates() {
    this.dslGateTemplates = this.dslService.buildTemplatesFromGates(this.dslGenericGates, this.getAllDbGates());
    if (this.dslGateTemplates.length > 0 && !this.dslGateTemplates.some(t => t.id === this.selectedDslTemplateId)) {
      this.selectedDslTemplateId = this.dslGateTemplates[0].id;
    }
  }

  ngOnInit() {

    this.userEmail = localStorage.getItem('userEmail') || '';

    this.transpileService.getBackends().subscribe(backends => {
      this.availableBackends = backends;
    });

    console.log("Notas:", this.storedNotesStr);

    this.selectedBackends = JSON.parse(localStorage.getItem('selectedBackends') || '[]');
    this.availableBackends = JSON.parse(localStorage.getItem('availableBackends') || '[]');

    const initSelectedTemplate = () => {
      const savedTemplateFileName = localStorage.getItem(this.LOCAL_STORAGE_KEYS.SELECTED_TEMPLATE_FILENAME);
      if (savedTemplateFileName) {
        const found = this.manager.templates.find(t => t.fileName === savedTemplateFileName);
        if (found && found.code && found.code.includes('#INITIALIZE#')) {
          this.manager.selectedTemplate = found;
          return;
        }
      }
      const circuitTpl = this.manager.templates.find(t => t.code && t.code.includes('#INITIALIZE#')) ||
        this.manager.templates.find(t => t.fileName.includes('circuit_editor')) ||
        this.manager.templates[0];
      if (circuitTpl) {
        this.manager.selectedTemplate = circuitTpl;
      }
    };

    if (this.manager.templates && this.manager.templates.length > 0) {
      initSelectedTemplate();
    }
    this.manager.templatesLoaded.subscribe(() => {
      initSelectedTemplate();
    });


    const savedRegistry = localStorage.getItem(this.LOCAL_STORAGE_KEYS.GATE_REGISTRY);
    if (savedRegistry) {
      this.gateRegistry = JSON.parse(savedRegistry);
    }

    this.refreshDslTemplates();
    localStorage.removeItem(this.LOCAL_STORAGE_KEYS.CUSTOM_GENERIC_GATES);
    this.loadTemporalGates();
    this.loadDslTokenUsage();


    this.qubitsConfigurationService.getQubitConfigurationNames().subscribe(
      qubitsConfigurationNames => {
        this.existingConfigurationNames = qubitsConfigurationNames;

        const savedConfigName = localStorage.getItem(this.LOCAL_STORAGE_KEYS.QUBITS_CONFIG_NAME);
        let configToLoad = savedConfigName || qubitsConfigurationNames[0];

        if (configToLoad) {
          this.selectedQubitsConfigurationName = configToLoad;
          this.onQubitsConfigurationChange(this.selectedQubitsConfigurationName, true);
          this.searchQuery = this.selectedQubitsConfigurationName;
        }
      });

    let sessionAttempts = 0;
    const initSession = setInterval(() => {
      this.userEmail = localStorage.getItem('userEmail') || '';
      if (this.userEmail) {
        clearInterval(initSession);
        this.loadProjectNames();

        const savedProjectId = localStorage.getItem('selectedProjectId_editor');
        if (savedProjectId) {
          this.selectedProjectId = savedProjectId;
          this.onProjectSelected();
        }
      } else if (++sessionAttempts >= 12) {
        clearInterval(initSession);
      }
    }, 250);
  }

  measureColumn(column: number) {
    if (!this.circuit)
      return

    let allMeasures = true;
    let occupied = false;

    for (let i = 0; i < this.circuit.qubits.length; i++) {
      let gate = this.circuit.qubits[i].gates[column];

      if (gate.name !== 'I' && gate.name !== '0') {
        occupied = true;
      }
      if (gate.name !== 'M' && gate.name !== 'I' && gate.name !== '0') {
        allMeasures = false;
        break;
      }
    }

    if (occupied && allMeasures) {
      for (let i = 0; i < this.circuit.qubits.length; i++) {
        const gate = new EdGate('I', 1);
        gate.columnIndex = column;
        this.circuit.qubits[i].gates[column] = gate;
      }

      this.gateRegistry = this.gateRegistry.filter(r => r.column !== column);
      this.saveState();
      return;
    }

    if (occupied) {
      let option = confirm("This column has other gates. Do you want to continue anyway?");
      if (!option)
        return;
    }

    for (let i = 0; i < this.circuit.qubits.length; i++) {
      const gate = new EdGate('I', 1);
      gate.columnIndex = column;
      this.circuit.qubits[i].gates[column] = gate;
    }

    this.gateRegistry = this.gateRegistry.filter(r => r.column !== column);

    const newTransactionId = `T-MEASURE-${Date.now()}-${column}`;

    for (let i = 0; i < this.circuit.qubits.length; i++) {
      const measureGate = new EdGate('M', 1);
      measureGate.columnIndex = column;

      (measureGate as any).transactionId = newTransactionId;
      (measureGate as any).gateId = `${newTransactionId}-${i}`;

      this.circuit.qubits[i].gates[column] = measureGate;

      this.gateRegistry.push({
        id: (measureGate as any).gateId,
        name: 'M',
        column: column,
        qubits: [i],
        parentQubit: i,
        transactionId: newTransactionId
      } as CircuitGate);
    }

    this.saveState();
  }

  saveCircuit(circuit: EdCircuit) {
    this.circuitsService.saveCircuit(circuit).subscribe(
      response => {
        alert("Circuit saved")
      },
      error => {
        this.error = error.error.message
      })
  }

  onCircuitChange(circuitName: string) {
    this.circuitsService.getCircuit(circuitName).subscribe(
      circuit => {
        if (circuit.qubits.length > this.qubitsConfiguration!.qubits) {
          alert("The selected qubits configuration has less qubits than the circuit")
          return
        }
        this.circuit = new EdCircuit()
        this.circuit.name = circuit.name
        for (let i = 0; i < circuit.qubits.length; i++) {
          let qubit = circuit.qubits[i]
          for (let j = 0; j < qubit.gates.length; j++) {
            let gate: EdGate = qubit.gates[j]
            this.circuit.qubits[i].gates[j] = gate
          }
        }
      },
      error => {
        this.error = error.error.message
      }
    )
  }

  onQubitsConfigurationChange(configurationName: string, isLoadingFromStorage: boolean = false) {
    this.qubitsConfigurationService.getQubitsConfiguration(configurationName).subscribe(
      qubitsConfiguration => {
        this.qubitsConfiguration = new QubitsConfiguration()
        this.qubitsConfiguration.name = qubitsConfiguration.name
        this.qubitsConfiguration.matrix = qubitsConfiguration.matrix
        this.qubitsConfiguration.qubits = qubitsConfiguration.qubits

        if (isLoadingFromStorage) {
          const savedCircuit = localStorage.getItem(this.LOCAL_STORAGE_KEYS.CIRCUIT);
          if (savedCircuit) {
            const loadedCircuitData = JSON.parse(savedCircuit);

            const loadedCircuit = new EdCircuit();
            loadedCircuit.name = loadedCircuitData.name;
            loadedCircuit.columns = loadedCircuitData.columns;

            loadedCircuit.qubits = loadedCircuitData.qubits.map((qubitData: any) => {
              const qubit = new EdQubit();
              qubit.gates = qubitData.gates.map((gateData: any, colIndex: number) => {
                const gate = new EdGate(gateData.name, gateData.qubits);
                Object.assign(gate, gateData);
                if (gate.columnIndex === undefined) {
                  gate.columnIndex = colIndex;
                }
                return gate;
              });
              return qubit;
            });

            this.circuit = loadedCircuit;

            this.circuit.resizeTo(this.qubitsConfiguration.qubits);
            setTimeout(() => {
              this.restoreGatesFromRegistry();
            }, 1000);
          } else {
            this.circuit = new EdCircuit()
            this.circuit.columns = 10
            this.circuit.resizeTo(this.qubitsConfiguration.qubits)
          }
        } else {
          if (!this.circuit) {
            this.circuit = new EdCircuit()
            this.circuit.columns = 10
          }
          this.circuit.resizeTo(this.qubitsConfiguration.qubits)
        }

        this.saveState();
        if (!isLoadingFromStorage && this.selectedProjectId) {
          this.isCircuitModified = true;
        }
      },
      error => {
        this.error = error.error.message
      })
  }

  restoreGatesFromRegistry() {
    if (!this.circuit || !this.gateRegistry) return;

    for (let i = 0; i < this.circuit.qubits.length; i++) {
      for (let j = 0; j < this.circuit.columns; j++) {
        const gate = new EdGate('I', 1);
        gate.columnIndex = j;
        this.circuit.qubits[i].gates[j] = gate;
      }
    }

    this.gateRegistry.forEach(registration => {
      const { name, column, qubits, parentQubit, transactionId } = registration;

      if (column >= this.circuit!.columns) return;

      if (parentQubit === qubits[0]) {
        const gateData = this.customizedGates.find(g => g.name === name)
          || this.basicGates?.find(g => g.name === name)
          || this.dslGenericGates.find(g => g.name === name)
          || this.temporalGates?.find(g => g.name === name)
          || new EdGate(name, qubits.length);
        const gate = gateData.copy();

        gate.qubits = qubits.length;
        (gate as any).gateId = registration.id;
        (gate as any).transactionId = transactionId;
        gate.targetQubits = qubits.slice(1);
        gate.parentQubit = undefined;
        gate.columnIndex = column;

        if ((registration as any).dslParams) {
          gate.dslParams = JSON.parse(JSON.stringify((registration as any).dslParams));
          gate.isDslGeneric = true;
          gate.isGeneric = true;
        }
        if (registration.isGeneric) {
          gate.isGeneric = true;
        }

        if (parentQubit < this.circuit!.qubits.length) {
          this.circuit!.qubits[parentQubit].gates[column] = gate;
        }

        for (let i = 1; i < qubits.length; i++) {
          const q = qubits[i];
          if (q < this.circuit!.qubits.length) {
            const filler = new EdGate('0', 1);
            filler.parentQubit = parentQubit;
            (filler as any).gateId = registration.id;
            (filler as any).transactionId = transactionId;
            filler.columnIndex = column;
            this.circuit!.qubits[q].gates[column] = filler;
          }
        }
      }
    });

  }

  getPhysicalQubit(qubit: number) {
    if (!this.qubitsConfiguration)
      return qubit
    return this.qubitsConfiguration.matrix[qubit]
  }

  generateCode(): Observable<any> {
    if (!this.circuit) {
      return new Observable(s => s.error("No circuit"));
    }

    // Only send codes for unsaved temporal gates (localStorage).
    // All basic, generic, and custom gates are fetched from DB by tp3.
    const temporalGateCodes: { [name: string]: string } = {};
    for (const tg of this.temporalGates || []) {
      if (tg && tg.name && tg.code) {
        temporalGateCodes[tg.name] = tg.code;
      }
    }

    const payloadTemplateName = (this.manager.selectedTemplate?.code && this.manager.selectedTemplate.code.includes('#INITIALIZE#'))
      ? this.manager.selectedTemplate.fileName
      : (this.manager.templates?.find(t => t.code && t.code.includes('#INITIALIZE#'))?.fileName || 'circuit_editor.template.txt');

    const payload = {
      templateName: payloadTemplateName,
      qubitsConfigurationName: this.qubitsConfiguration?.name,
      circuit: this.circuit,
      gateRegistry: this.gateRegistry,
      gateCodes: temporalGateCodes
    };

    const obs = this.circuitsService.generateCode(payload).pipe(shareReplay(1));
    obs.subscribe({
      next: response => {
        this.responseReceived = response;
        this.code = response?.CODE || '';
      },
      error: error => {
        console.error("Backend code generation error:", error);
        this.code = `# Error generating code from backend: ${error?.error?.message || error?.message || 'Unknown error'}`;
      }
    });
    return obs;
  }

  addColumn() {
    this.circuit!.addColumn();
    this.saveState();
  }

  removeColumn() {
    this.circuit!.removeColumn();
    this.saveState();
  }

  placeGate(startQubit: number, column: number) {
    if (!this.selectedGate || !this.qubitsConfiguration)
      return;

    const requiredQubits = this.selectedGate.qubits;
    const circuitLength = this.circuit!.qubits.length;

    if (startQubit + requiredQubits > circuitLength) {
      const requiredTotal = startQubit + requiredQubits;
      if (this.qubitsConfiguration) {
        this.qubitsConfiguration.qubits = requiredTotal;
        this.qubitsConfiguration.matrix = Array.from({ length: requiredTotal }, (_, i) => i);
      }
      this.circuit!.resizeTo(requiredTotal);
    }

    const selectedQubits: number[] = [];
    for (let i = 0; i < requiredQubits; i++) {
      selectedQubits.push(startQubit + i);
    }

    if (!this.areQubitsAvailable(selectedQubits, column)) {
      alert(`Cannot place ${this.selectedGate.name} starting at q${startQubit}. One or more required qubits (q${selectedQubits.join(', q')}) are already occupied.`);
      return;
    }
    this.confirmGatePlacement2(startQubit, column);
  }

  areQubitsAvailable(qubitsIndices: number[], column: number): boolean {
    if (!this.circuit) return false;

    for (const qubitIndex of qubitsIndices) {
      if (qubitIndex >= this.circuit.qubits.length) {
        return false;
      }

      const gate = this.circuit.qubits[qubitIndex].gates[column];

      if (!gate || gate.name !== "I") {
        return false;
      }
    }

    return true;
  }

  confirmGatePlacement2(mainQubit: number, column: number) {

    if (!this.selectedGate || !this.qubitsConfiguration)
      return;

    const requiredQubits = this.selectedGate.qubits;

    const selectedQubits: number[] = [];

    if (mainQubit + requiredQubits > this.circuit!.qubits.length) {
      const requiredTotal = mainQubit + requiredQubits;
      if (this.qubitsConfiguration) {
        this.qubitsConfiguration.qubits = requiredTotal;
        this.qubitsConfiguration.matrix = Array.from({ length: requiredTotal }, (_, i) => i);
      }
      this.circuit!.resizeTo(requiredTotal);
    }

    for (let i = 0; i < requiredQubits; i++) {
      selectedQubits.push(mainQubit + i);
    }

    const newGateId = `T-${Date.now()}`;
    const uniqueGateId = `${newGateId}-${mainQubit}`;

    const gate = this.selectedGate.copy();

    (gate as any).gateId = uniqueGateId;
    (gate as any).transactionId = newGateId;

    this.gateRegistry.push({
      id: uniqueGateId,
      name: gate.name!,
      column: column,
      qubits: selectedQubits,
      parentQubit: mainQubit,
      transactionId: newGateId,
      dslParams: (gate as any).dslParams ? JSON.parse(JSON.stringify((gate as any).dslParams)) : undefined,
      isGeneric: Boolean(gate.isGeneric || gate.isBasicGate || gate.isDslGeneric)
    } as CircuitGate);

    this.circuit!.qubits[mainQubit].gates[column] = gate;
    this.circuit!.qubits[mainQubit].gates[column].targetQubits = selectedQubits.slice(1);
    this.circuit!.qubits[mainQubit].gates[column].parentQubit = undefined;
    this.circuit!.qubits[mainQubit].gates[column].columnIndex = column;


    for (let i = 1; i < selectedQubits.length; i++) {
      const q = selectedQubits[i];
      const filler = new EdGate('0', 1);
      filler.parentQubit = mainQubit;
      (filler as any).gateId = uniqueGateId;
      (filler as any).transactionId = newGateId;
      filler.columnIndex = column;

      this.circuit!.qubits[q].gates[column] = filler;
    }

    this.qubitsConsecutivos = true;
    console.log("Gate Registry after placement:", this.gateRegistry);
    this.saveState();
  }

  showGatePlacementModal = false;
  pendingColumn: number | null = null;
  selectedQubitsForGate: number[] = [];

  placeGateSpecification(startQubit: number, column: number) {
    if (!this.selectedGate || !this.qubitsConfiguration) return;

    this.pendingColumn = column;
    this.selectedQubitsForGate = [];

    this.openQubitSelectionModal(column)
    this.showGatePlacementModal = true;
  }

  toggleQubitSelection(index: number, event: any) {
    if (event.target.checked) {
      if (this.selectedQubitsForGate.length >= this.selectedGate!.qubits) {
        event.target.checked = false;
        this.qubitSelectionNotice = `Maximum ${this.selectedGate!.qubits} qubit(s) selected — uncheck one first to choose q${index}.`;
        return;
      }
      this.qubitSelectionNotice = '';
      this.selectedQubitsForGate.push(index);
    } else {
      this.qubitSelectionNotice = '';
      this.selectedQubitsForGate = this.selectedQubitsForGate.filter(i => i !== index);
    }
  }

  onReassignColumnChange(newCol: number) {
    this.pendingColumn = Number(newCol);
    const available = new Set(this.getAvailableQubits(this.pendingColumn));
    this.selectedQubitsForGate = this.selectedQubitsForGate.filter(q => available.has(q));
    this.qubitSelectionNotice = '';
  }

  confirmGatePlacement(selectedQubits: number[], column: number) {

    if (!this.selectedGate || this.pendingColumn === null) return;

    const selected = [...this.selectedQubitsForGate].sort((a, b) => a - b);

    if (selected.length === 0) {
      this.qubitSelectionNotice = 'Please select at least one qubit.';
      return;
    }

    if (selected.length !== this.selectedGate.qubits) {
      this.qubitSelectionNotice = `This gate requires exactly ${this.selectedGate.qubits} qubit(s).`;
      return;
    }

    if (this.reassigningPlacedGateContext) {
      const ctx = this.reassigningPlacedGateContext;
      const targetColumn = this.pendingColumn;

      this.clearPlacedGateInstance(ctx.oldQubits, ctx.sourceColumn, ctx.transactionId);
      this.placeConfiguredGateOnExactQubits(ctx.gateTemplate, selected, targetColumn);

      this.selectedGate = ctx.previousSelectedGate;
      this.reassigningPlacedGateContext = null;
      this.qubitSelectionNotice = '';
      this.showGatePlacementModal = false;
      this.pendingColumn = null;
      this.selectedQubitsForGate = [];
      this.mensajeTemporal = `Updated qubits for '${ctx.gateTemplate.name}' → Col ${targetColumn} (${this.formatQubitsLabel(selected)}).`;
      setTimeout(() => this.mensajeTemporal = '', 2500);
      return;
    }

    const transactionId = `T-${Date.now()}-${++this.transactionSeq}`;
    column = this.pendingColumn;

    const groups: number[][] = [];
    let currentGroup: number[] = [selected[0]];

    for (let i = 1; i < selected.length; i++) {
      if (selected[i] === selected[i - 1] + 1) {
        currentGroup.push(selected[i]);
      } else {
        groups.push(currentGroup);
        currentGroup = [selected[i]];
      }
    }
    groups.push(currentGroup);

    for (const group of groups) {
      const uniqueGateId = `${transactionId}-${group[0]}`;
      const gate = this.selectedGate.copy();
      const mainQubit = group[0];

      gate.qubits = group.length;

      (gate as any).gateId = uniqueGateId;
      (gate as any).transactionId = transactionId;
      if ((this.selectedGate as any).dslParams) {
        (gate as any).dslParams = JSON.parse(JSON.stringify((this.selectedGate as any).dslParams));
        (gate as any).isDslGeneric = true;
      }
      if ((this.selectedGate as any).isGeneric) {
        (gate as any).isGeneric = true;
      }

      this.gateRegistry.push({
        id: uniqueGateId,
        name: gate.name!,
        column: column,
        qubits: group,
        parentQubit: mainQubit,
        transactionId: transactionId,
        dslParams: (gate as any).dslParams ? JSON.parse(JSON.stringify((gate as any).dslParams)) : undefined,
        isGeneric: Boolean(gate.isGeneric || gate.isBasicGate || gate.isDslGeneric)
      } as CircuitGate);


      this.circuit!.qubits[mainQubit].gates[column] = gate;
      this.circuit!.qubits[mainQubit].gates[column].targetQubits = group.slice(1);
      this.circuit!.qubits[mainQubit].gates[column].parentQubit = undefined;
      this.circuit!.qubits[mainQubit].gates[column].columnIndex = column;

      for (let i = 1; i < group.length; i++) {
        const q = group[i];
        const filler = new EdGate('0', 1);
        filler.parentQubit = mainQubit;
        (filler as any).gateId = uniqueGateId;
        (filler as any).transactionId = transactionId;
        filler.columnIndex = column;

        this.circuit!.qubits[q].gates[column] = filler;
      }
    }

    this.showGatePlacementModal = false;
    this.pendingColumn = null;
    this.currentStartQubit = null;
    this.currentColumn = null;

    this.qubitsConsecutivos = false;

    console.log("Gate Registry after placement:", this.gateRegistry);
    this.saveState();
  }

  getGateRowspan(gate: any): number {
    if (!gate || !gate.targetQubits) return 1;

    const min = Math.min(...gate.targetQubits);
    const max = Math.max(...gate.targetQubits);

    return max - min + 1;
  }

  cancelGatePlacement() {
    if (this.reassigningPlacedGateContext) {
      this.selectedGate = this.reassigningPlacedGateContext.previousSelectedGate;
    }
    this.showGatePlacementModal = false;
    this.reassigningPlacedGateContext = null;
    this.qubitSelectionNotice = '';
    this.pendingColumn = null;
    this.selectedQubitsForGate = [];
    this.currentStartQubit = null;
    this.currentColumn = null;
  }





  getGate(qubit: number, column: number): EdGate | null {
    if (!this.circuit)
      return null;
    return this.circuit.qubits[qubit].gates[column]
  }

  selectGate(gate: EdGate) {
    if (this.selectedGate === gate) {
      this.selectedGate = undefined;
    } else {
      this.selectedGate = gate;
    }
  }

  createCustomizedGate() {
    this.selectedGate = new EdGate('', 1);
    console.log("Selected gate: ", this.selectedGate);
    this.creatingNewGate = true;
    //this.selectedGate = undefined;

    this.mostrarModalCrear = true;
  }

  addCustomizedGate() {
    this.creatingNewGate = false;
    this.qiskitService.saveGate(this.selectedGate!).subscribe(
      ok => {
        this.customizedGates.push(this.selectedGate!);
        this.invalidateDbGatesCache();
        this.mensajeTemporal = 'Gate created successfully';
        this.selectedGate = undefined;
        this.mostrarModalCrear = false;
        setTimeout(() => {
          this.mensajeTemporal = '';
        }, 2000);
      },
      error => {
        this.error = error.error.message
      }
    )
  }

  deleteFromServer() {
    if (!this.selectedGate)
      return
    this.creatingNewGate = false;
    this.qiskitService.deleteFromServer(this.selectedGate!).subscribe(
      ok => {
        this.customizedGates = this.customizedGates.filter(g => g.name !== this.selectedGate!.name);
        this.invalidateDbGatesCache();
        this.selectedGate = undefined;
        this.gateToDelete = undefined;
        this.showDeleteModal = false;
        this.mensajeTemporal = 'Gate deleted successfully';
        setTimeout(() => {
          this.mensajeTemporal = '';
        }, 2000);
      },
      error => {
        this.error = error.error.message
      }
    )
  }

  cancel() {
    this.selectedGate = undefined;
    this.mostrarModalCrear = false;
  }

  @HostListener('document:click')
  onDocumentClickClosePlacedMenu() {
    if (this.placedGateContextMenu.visible) {
      this.closePlacedGateMenu();
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeClosePlacedMenu() {
    if (this.placedGateContextMenu.visible) {
      this.closePlacedGateMenu();
    }
    if (this.movingPlacedGateContext) {
      this.cancelMovePlacedGate();
    }
  }

  @HostListener('window:scroll')
  onScrollClosePlacedMenu() {
    if (this.placedGateContextMenu.visible) {
      this.closePlacedGateMenu();
    }
  }

  private resolveConfigurableSourceGate(placedGate: EdGate): EdGate | null {
    if (!placedGate) return null;
    const dslType = (placedGate as any).dslParams?.type || placedGate.dslType || placedGate.name || '';
    const allDb = this.getAllDbGates();
    const byType = allDb.find(g => (g.name || '').toLowerCase() === dslType.toLowerCase())
      || (this.temporalGates || []).find(g => (g.name || '').toLowerCase() === (placedGate.name || '').toLowerCase());

    if (byType && (byType.isBasicGate || byType.isGeneric || byType.isDslGeneric || byType.isTemporal)) {
      return byType;
    }
    if (placedGate.isBasicGate || placedGate.isGeneric || placedGate.isDslGeneric || placedGate.isTemporal || (placedGate as any).dslParams) {
      return placedGate;
    }
    return null;
  }

  private getPlacedGateQubits(placedGate: EdGate, qubit: number): number[] {
    const txId = (placedGate as any).transactionId;
    if (txId) {
      const regs = this.gateRegistry.filter(r => r.transactionId === txId);
      const set = new Set<number>();
      for (const r of regs) {
        for (const q of (r.qubits || [])) set.add(q);
      }
      if (set.size > 0) {
        return Array.from(set).sort((a, b) => a - b);
      }
    }
    const fallback = [qubit, ...(placedGate.targetQubits || [])];
    return Array.from(new Set(fallback)).sort((a, b) => a - b);
  }

  private formatQubitsLabel(qubits: number[]): string {
    if (!qubits || qubits.length === 0) return '';
    if (qubits.length === 1) return `q${qubits[0]}`;
    const isContiguous = qubits.every((q, idx) => idx === 0 || q === qubits[idx - 1] + 1);
    if (isContiguous) {
      return `q${qubits[0]}..q${qubits[qubits.length - 1]}`;
    }
    return qubits.map(q => `q${q}`).join(', ');
  }

  openPlacedGateMenu(event: MouseEvent, qubit: number, column: number) {
    event.preventDefault();
    event.stopPropagation();
    if (!this.circuit) return;

    const clickedGate = this.circuit.qubits[qubit]?.gates[column];
    if (!clickedGate || clickedGate.name === 'I' || (clickedGate.parentQubit !== undefined && clickedGate.name === '0')) {
      this.closePlacedGateMenu();
      return;
    }

    if (this.movingPlacedGateContext) {
      if (event.type === 'click') {
        const clickedTx = (clickedGate as any).transactionId;
        if (this.movingPlacedGateContext.mode === 'move' && clickedTx && clickedTx === this.movingPlacedGateContext.transactionId) {
          this.completeMovePlacedGate(qubit, column);
        } else {
          const verb = this.movingPlacedGateContext.mode === 'duplicate' ? 'duplicate' : 'move';
          this.triggerMoveError(`Col ${column} · q${qubit} is occupied by ${clickedGate.name}. Choose a highlighted free cell to ${verb}.`);
        }
        return;
      }
      this.cancelMovePlacedGate();
    }

    const qubits = this.getPlacedGateQubits(clickedGate, qubit);
    const sourceGate = this.resolveConfigurableSourceGate(clickedGate);

    const menuWidth = 216;
    const menuHeight = sourceGate ? 240 : 204;
    const x = Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8));

    this.placedGateContextMenu = {
      visible: true,
      x,
      y,
      qubit,
      column,
      gateName: clickedGate.name || 'Gate',
      qubitsLabel: this.formatQubitsLabel(qubits),
      canEdit: Boolean(sourceGate)
    };
  }

  closePlacedGateMenu() {
    this.placedGateContextMenu.visible = false;
  }

  private buildPlacedGateTemplate(placedGate: EdGate, qubit: number): {
    transactionId: string;
    oldQubits: number[];
    gateTemplate: EdGate;
  } {
    const transactionId = (placedGate as any).transactionId || '';
    const regs = transactionId ? this.gateRegistry.filter(r => r.transactionId === transactionId) : [];
    const oldQubits = this.getPlacedGateQubits(placedGate, qubit);

    const gateTemplate = placedGate.copy();
    gateTemplate.qubits = oldQubits.length;
    const regParams = regs[0]?.dslParams || (placedGate as any).dslParams;
    if (regParams) {
      (gateTemplate as any).dslParams = JSON.parse(JSON.stringify(regParams));
    }
    if (regs[0]?.isGeneric) {
      gateTemplate.isGeneric = true;
    }
    return { transactionId, oldQubits, gateTemplate };
  }

  private findConflictingQubits(targetQubits: number[], column: number, ignoreTransactionId?: string): number[] {
    if (!this.circuit) return [];
    const conflicting: number[] = [];
    for (const q of targetQubits) {
      if (q < this.circuit.qubits.length) {
        const existingCell = this.circuit.qubits[q].gates[column];
        if (existingCell && existingCell.name !== 'I' && (!ignoreTransactionId || (existingCell as any).transactionId !== ignoreTransactionId)) {
          conflicting.push(q);
        }
      }
    }
    return conflicting;
  }

  private clearPlacedGateInstance(qubits: number[], column: number, transactionId?: string): void {
    if (!this.circuit) return;
    for (const q of qubits) {
      if (q >= 0 && q < this.circuit.qubits.length) {
        const empty = new EdGate('I', 1);
        empty.columnIndex = column;
        this.circuit.qubits[q].gates[column] = empty;
      }
    }
    if (transactionId) {
      this.gateRegistry = this.gateRegistry.filter(r => r.transactionId !== transactionId);
    }
  }

  startSelectQubitsForPlacedGate() {
    const { qubit, column } = this.placedGateContextMenu;
    this.closePlacedGateMenu();
    this.cancelMovePlacedGate();
    if (!this.circuit || qubit < 0 || column < 0) return;

    const placedGate = this.circuit.qubits[qubit]?.gates[column];
    if (!placedGate || placedGate.name === 'I') return;

    const { transactionId, oldQubits, gateTemplate } = this.buildPlacedGateTemplate(placedGate, qubit);

    this.reassigningPlacedGateContext = {
      transactionId,
      sourceColumn: column,
      oldQubits,
      gateTemplate,
      previousSelectedGate: this.selectedGate
    };
    this.selectedGate = gateTemplate;
    this.pendingColumn = column;
    this.selectedQubitsForGate = [...oldQubits];
    this.qubitSelectionNotice = '';
    this.showGatePlacementModal = true;
  }

  startMovePlacedGateFromMenu(mode: 'move' | 'duplicate' = 'move') {
    const { qubit, column } = this.placedGateContextMenu;
    this.closePlacedGateMenu();
    this.cancelMovePlacedGate();
    if (!this.circuit || qubit < 0 || column < 0) return;

    const placedGate = this.circuit.qubits[qubit]?.gates[column];
    if (!placedGate || placedGate.name === 'I') return;

    const { transactionId, oldQubits, gateTemplate } = this.buildPlacedGateTemplate(placedGate, qubit);
    const relativeOffsets = oldQubits.map(q => q - oldQubits[0]);

    this.movingPlacedGateContext = {
      mode,
      transactionId,
      sourceColumn: column,
      oldQubits,
      relativeOffsets,
      gateName: placedGate.name || 'Gate',
      gateTemplate
    };
    this.moveHoverPreview = null;
    this.moveErrorMessage = '';
    this.moveErrorShake = false;
  }

  startDuplicatePlacedGateFromMenu() {
    this.startMovePlacedGateFromMenu('duplicate');
  }

  cancelMovePlacedGate() {
    if (this.moveErrorShakeTimer) {
      clearTimeout(this.moveErrorShakeTimer);
      this.moveErrorShakeTimer = null;
    }
    this.movingPlacedGateContext = null;
    this.moveHoverPreview = null;
    this.moveErrorMessage = '';
    this.moveErrorShake = false;
  }

  private triggerMoveError(message: string) {
    this.moveErrorMessage = message;
    this.moveErrorShake = false;
    if (this.moveErrorShakeTimer) {
      clearTimeout(this.moveErrorShakeTimer);
      this.moveErrorShakeTimer = null;
    }
    this.moveErrorShakeTimer = setTimeout(() => {
      this.moveErrorShake = true;
      this.moveErrorShakeTimer = setTimeout(() => {
        this.moveErrorShake = false;
        this.moveErrorShakeTimer = null;
      }, 320);
    }, 0);
  }

  onMoveHoverCell(qubit: number, column: number) {
    if (!this.movingPlacedGateContext || !this.circuit) return;
    const ctx = this.movingPlacedGateContext;
    const targetQubits = ctx.relativeOffsets.map(off => qubit + off);
    const ignoreTxId = ctx.mode === 'move' ? ctx.transactionId : undefined;
    const conflictingQubits = this.findConflictingQubits(targetQubits, column, ignoreTxId);

    const valid = conflictingQubits.length === 0;
    this.moveHoverPreview = {
      column,
      startQubit: qubit,
      targetQubits,
      conflictingQubits,
      valid
    };
    if (valid && this.moveErrorMessage) {
      this.moveErrorMessage = '';
    }
  }

  onMoveLeaveGrid() {
    this.moveHoverPreview = null;
  }

  getMovePreviewClass(qubit: number, column: number): 'valid' | 'invalid' | '' {
    if (!this.moveHoverPreview || this.moveHoverPreview.column !== column) return '';
    if (!this.moveHoverPreview.targetQubits.includes(qubit)) return '';
    return this.moveHoverPreview.valid ? 'valid' : 'invalid';
  }

  isMoveConflictGate(qubit: number, column: number): boolean {
    if (!this.moveHoverPreview || this.moveHoverPreview.valid || this.moveHoverPreview.column !== column || !this.circuit) {
      return false;
    }
    const cell = this.circuit.qubits[qubit]?.gates[column];
    if (!cell || cell.name === 'I') return false;
    const gateQubits = [qubit, ...(cell.targetQubits || [])];
    return gateQubits.some(q => this.moveHoverPreview!.conflictingQubits.includes(q));
  }

  getMovePreviewLabel(): string {
    if (!this.moveHoverPreview) return '';
    const range = this.formatQubitsLabel(this.moveHoverPreview.targetQubits);
    if (this.moveHoverPreview.valid) {
      return `Col ${this.moveHoverPreview.column} · ${range}`;
    }
    const conflicts = this.moveHoverPreview.conflictingQubits.map(q => `q${q}`).join(', ');
    return `Blocked at Col ${this.moveHoverPreview.column} (${conflicts} occupied)`;
  }

  isGateBeingMoved(qubit: number, column: number): boolean {
    if (!this.movingPlacedGateContext || !this.circuit) return false;
    if (column !== this.movingPlacedGateContext.sourceColumn) return false;
    const cell = this.circuit.qubits[qubit]?.gates[column];
    if (!cell || cell.name === 'I') return false;
    const txId = (cell as any).transactionId;
    return Boolean(txId && txId === this.movingPlacedGateContext.transactionId);
  }

  completeMovePlacedGate(destStartQubit: number, destColumn: number) {
    if (!this.movingPlacedGateContext || !this.circuit) return;
    const ctx = this.movingPlacedGateContext;

    const targetQubits = ctx.relativeOffsets.map(off => destStartQubit + off);

    // No-op if moving back onto exact same position
    if (
      ctx.mode === 'move' &&
      destColumn === ctx.sourceColumn &&
      targetQubits.length === ctx.oldQubits.length &&
      targetQubits.every((q, idx) => q === ctx.oldQubits[idx])
    ) {
      this.cancelMovePlacedGate();
      return;
    }

    // Verify no target cell is occupied (in duplicate mode, even the source gate counts as occupied)
    const ignoreTxId = ctx.mode === 'move' ? ctx.transactionId : undefined;
    const conflictingQubits = this.findConflictingQubits(targetQubits, destColumn, ignoreTxId);

    if (conflictingQubits.length > 0) {
      const conflicts = conflictingQubits.map(q => `q${q}`).join(', ');
      this.triggerMoveError(
        `Cannot place ${ctx.gateName} at Col ${destColumn} (${this.formatQubitsLabel(targetQubits)}): ${conflicts} already occupied.`
      );
      return;
    }

    if (ctx.mode === 'move') {
      this.clearPlacedGateInstance(ctx.oldQubits, ctx.sourceColumn, ctx.transactionId);
    }
    this.placeConfiguredGateOnExactQubits(ctx.gateTemplate, targetQubits, destColumn);

    const actionWord = ctx.mode === 'duplicate' ? 'Duplicated' : 'Moved';
    this.cancelMovePlacedGate();
    this.mensajeTemporal = `${actionWord} '${ctx.gateName}' to Col ${destColumn} (${this.formatQubitsLabel(targetQubits)}).`;
    setTimeout(() => this.mensajeTemporal = '', 2500);
  }

  deletePlacedGateFromMenu() {
    const { qubit, column } = this.placedGateContextMenu;
    this.closePlacedGateMenu();
    if (qubit >= 0 && column >= 0) {
      this.removeGate(qubit, column);
    }
  }

  editPlacedGateFromMenu() {
    const { qubit, column } = this.placedGateContextMenu;
    this.closePlacedGateMenu();
    this.cancelMovePlacedGate();
    if (!this.circuit || qubit < 0 || column < 0) return;

    const placedGate = this.circuit.qubits[qubit]?.gates[column];
    if (!placedGate || placedGate.name === 'I') return;

    const sourceGate = this.resolveConfigurableSourceGate(placedGate);
    if (!sourceGate) return;

    const txId = (placedGate as any).transactionId || '';
    const regs = txId ? this.gateRegistry.filter(r => r.transactionId === txId) : [];
    const oldQubits = this.getPlacedGateQubits(placedGate, qubit);

    const existingDslParams = (regs[0]?.dslParams || (placedGate as any).dslParams || {});
    const editSeedGate = sourceGate.copy();
    editSeedGate.qubits = oldQubits.length;
    editSeedGate.dslParams = JSON.parse(JSON.stringify(existingDslParams));

    this.editingPlacedGateContext = {
      transactionId: txId,
      column,
      oldQubits,
      originalGate: placedGate
    };
    this.currentStartQubit = oldQubits[0];
    this.currentColumn = column;

    this.openDslGatePlacementModal(editSeedGate);
    this.dslPlacementName = placedGate.name || this.selectedDslGenericType;
    this.temporalGateName = this.dslPlacementName;
  }

  private placeConfiguredGateOnExactQubits(configuredGate: EdGate, selectedQubits: number[], column: number) {
    if (!this.circuit || selectedQubits.length === 0) return;
    const selected = [...selectedQubits].sort((a, b) => a - b);

    const maxQubit = selected[selected.length - 1];
    if (maxQubit >= this.circuit.qubits.length) {
      const requiredTotal = maxQubit + 1;
      if (this.qubitsConfiguration) {
        this.qubitsConfiguration.qubits = requiredTotal;
        this.qubitsConfiguration.matrix = Array.from({ length: requiredTotal }, (_, i) => i);
      }
      this.circuit.resizeTo(requiredTotal);
    }

    const transactionId = `T-${Date.now()}-${++this.transactionSeq}`;
    const groups: number[][] = [];
    let currentGroup: number[] = [selected[0]];
    for (let i = 1; i < selected.length; i++) {
      if (selected[i] === selected[i - 1] + 1) {
        currentGroup.push(selected[i]);
      } else {
        groups.push(currentGroup);
        currentGroup = [selected[i]];
      }
    }
    groups.push(currentGroup);

    for (const group of groups) {
      const uniqueGateId = `${transactionId}-${group[0]}`;
      const gate = configuredGate.copy();
      const mainQubit = group[0];
      gate.qubits = group.length;
      (gate as any).gateId = uniqueGateId;
      (gate as any).transactionId = transactionId;
      if ((configuredGate as any).dslParams) {
        (gate as any).dslParams = JSON.parse(JSON.stringify((configuredGate as any).dslParams));
      }

      this.gateRegistry.push({
        id: uniqueGateId,
        name: gate.name!,
        column,
        qubits: group,
        parentQubit: mainQubit,
        transactionId,
        dslParams: (gate as any).dslParams ? JSON.parse(JSON.stringify((gate as any).dslParams)) : undefined,
        isGeneric: Boolean(gate.isGeneric || gate.isBasicGate || gate.isDslGeneric)
      } as CircuitGate);

      this.circuit.qubits[mainQubit].gates[column] = gate;
      this.circuit.qubits[mainQubit].gates[column].targetQubits = group.slice(1);
      this.circuit.qubits[mainQubit].gates[column].parentQubit = undefined;
      this.circuit.qubits[mainQubit].gates[column].columnIndex = column;

      for (let i = 1; i < group.length; i++) {
        const q = group[i];
        const filler = new EdGate('0', 1);
        filler.parentQubit = mainQubit;
        (filler as any).gateId = uniqueGateId;
        (filler as any).transactionId = transactionId;
        filler.columnIndex = column;
        this.circuit.qubits[q].gates[column] = filler;
      }
    }

    this.qubitsConsecutivos = groups.length === 1;
    this.saveState();
  }

  removeGate(qubit: number, column: number) {
    if (!this.circuit) return;

    const clickedGate = this.circuit.qubits[qubit].gates[column];
    if (!clickedGate || clickedGate.name === 'I' || (clickedGate.parentQubit !== undefined && clickedGate.name === '0')) return;

    const transactionId = (clickedGate as any).transactionId;

    if (!transactionId) {
      console.error("Clicked gate is missing the transaction ID.");
      return;
    }

    if (this.movingPlacedGateContext?.transactionId === transactionId) {
      this.cancelMovePlacedGate();
    }

    const gatesToRemove = this.gateRegistry.filter(r => r.transactionId === transactionId);

    if (gatesToRemove.length === 0) {
      console.error(`No records found for transaction ID: ${transactionId}.`);
      return;
    }

    for (const registration of gatesToRemove) {
      const { id, name, qubits } = registration;

      for (const q of qubits) {
        if (q >= 0 && q < this.circuit.qubits.length) {
          const gate = new EdGate('I', 1);
          gate.columnIndex = column;
          this.circuit.qubits[q].gates[column] = gate;
        }
      }

      console.log(`Eliminado grupo "${name}" (ID: ${id}) en qubits:`, qubits.sort((a, b) => a - b));
    }

    this.gateRegistry = this.gateRegistry.filter(r => r.transactionId !== transactionId);

    console.log(`¡Transacción ${transactionId} eliminada! Registros restantes:`, this.gateRegistry.length);
    this.saveState();
  }

  editGate(gate: EdGate) {
    this.selectedGate = Object.assign({}, gate);
    this.creatingNewGate = true;
  }

  copyCode() {
    let wholeCode = document.getElementById("codeArea")
    let range = document.createRange()
    range.selectNode(wholeCode!)
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.execCommand("copy")
    window.getSelection()!.removeAllRanges()
  }

  onTemplateChange(selected: CodeTemplate) {
    this.manager.selectedTemplate = this.manager.templates.find(t => t.fileName == selected.fileName) || new CodeTemplate("", "", "")
    this.saveState();
  }


  onSearchInput() {
    // Aquí no se hace nada porque el <datalist> ya lo hace
  }

  onTabPress(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      this.selectCOnfigIfMatch();
    }
  }

  onFocusInput() {

  }

  selectCOnfigIfMatch() {
    this.qubitsConfigurationService.getQubitConfigurationNames().subscribe(configNames => {
      const match = configNames.find(name => name.toLowerCase() === this.searchQuery.toLowerCase());
      if (match) {
        this.qubitsConfiguration = new QubitsConfiguration()

        if (!this.circuit) {
          this.circuit = new EdCircuit()
          this.circuit.columns = 10
          this.circuit.resizeTo(this.qubitsConfiguration.qubits)
        } else {
          this.circuit.resizeTo(this.qubitsConfiguration.qubits)
        }
      }
    });
  }

  clearSearch() {
    this.searchQuery = '';
  }

  searchTemplate() {
    const match = this.manager.templates.find(
      template => template.fileName.toLowerCase() === this.searchQuery.trim().toLowerCase()
    );

    if (match) {
      this.manager.selectedTemplate = match;
    } else {
      console.warn('No se encontró ningún template con ese nombre.');
    }
  }

  searchConfiguration() {
    this.qubitsConfigurationService.getQubitConfigurationNames().subscribe(configNames => {
      const match = configNames.find(name => name.toLowerCase() === this.searchQuery.toLowerCase());
      if (match) {
        this.selectedQubitsConfigurationName = match;
        this.onQubitsConfigurationChange(this.selectedQubitsConfigurationName);
        console.log("Qubit configuration changed. Clearing circuit and gate registry.");
        this.circuit = new EdCircuit();
        this.circuit.columns = 10;
        if (this.qubitsConfiguration) {
          this.circuit.resizeTo(this.qubitsConfiguration.qubits);
        }
        this.gateRegistry = [];
        this.saveState();
      } else {
        console.warn('No se encontró ninguna configuracion con ese nombre.');
      }
    });
  }

  showModalCode() {
    this.isEditingCode = false;
    this.modalCodigo = true;
    this.code = '# Generating Qiskit code from backend...';
    this.generateCode();
  }

  toggleEditCode() {
    this.isEditingCode = !this.isEditingCode;
  }

  get codeLinesCount(): number {
    if (!this.code) return 15;
    const lines = this.code.split('\n').length;
    return lines > 5 ? lines : 5;
  }

  copiarCodigo() {
    const codigo = this.code?.toString() || '';
    navigator.clipboard.writeText(codigo).then(() => {
      console.log('Código copiado al portapapeles');
      this.mensajeTemporal2 = 'Code copied';
      setTimeout(() => {
        this.mensajeTemporal2 = '';
      }, 1000);
    }).catch(err => {
      console.error('Error al copiar el código:', err);
    });
  }

  copiarCodigoGate() {
    const codigo = this.selectedGate?.code.toString() || '';
    navigator.clipboard.writeText(codigo).then(() => {
      this.mensajeTemporal2 = 'Code copied';
      setTimeout(() => {
        this.mensajeTemporal2 = '';
      }, 1000);
    }).catch(err => {
      console.error('Error al copiar el código:', err);
    });
  }

  gateExists(): boolean {
    const name = this.selectedGate?.name?.trim();
    if (!name) return false;
    return this.basicGates.some(g => g.name === name)
      || this.dslGenericGates.some(g => g.name === name)
      || this.customizedGates.some(g => g.name === name);
  }

  gateQubitsInput(): boolean {
    if (this.selectedGate!.qubits <= 0) {
      return true;
    }
    return false;
  }

  gateDescriptionInput(): boolean {
    if (this.selectedGate!.description?.trim() === '') {
      return true;
    }
    return false;
  }

  codeInput() {
    if (this.selectedGate!.code?.trim() === '') {
      return true;
    }
    return false;
  }

  openDeleteModal(gate: any, index: number) {
    this.gateToDelete = gate;
    this.deleteIndex = index;
    this.showDeleteModal = true;
  }

  confirmDelete() {
    this.deleteFromServer();
    this.selectedGate = this.gateToDelete;
  }

  cancelDelete() {
    this.gateToDelete = undefined;
    this.showDeleteModal = false;
  }

  codeShowGates(gate: any) {
    this.selectedGate = gate;
    this.modalCodigoGate = true;
  }

  transpileCodigo() {
    this.modalTranspile = true;
  }

  selectBackend(backend: Backend) {
    this.selectedBackends.push(backend);
    this.availableBackends = this.availableBackends.filter(b => b.name !== backend.name);
    localStorage.setItem('selectedBackends', JSON.stringify(this.selectedBackends));
    localStorage.setItem('availableBackends', JSON.stringify(this.availableBackends));
  }

  deselectBackend(backend: Backend) {
    this.availableBackends.push(backend);
    this.selectedBackends = this.selectedBackends.filter(b => b.name !== backend.name);
    localStorage.setItem('selectedBackends', JSON.stringify(this.selectedBackends));
    localStorage.setItem('availableBackends', JSON.stringify(this.availableBackends));
  }

  transpile() {
    try {
      const backendsToTranspile = this.selectedBackends.map(b => b.name);
      if (this.code) {
        this.transpileService.transpile(this.code, backendsToTranspile, this.circuitName).subscribe(result => {
          this.transpiledCode = result;
        });
      }

      this.mensajeTemporal = 'The code will be transpiled.';
      setTimeout(() => {
        this.mensajeTemporal = '';
      }
        , 2000);
    } catch (error) {
      console.error('Error during transpilation:', error);
      this.mensajeTemporal = 'Error during transpilation. Please try again.';
      setTimeout(() => {
        this.mensajeTemporal = '';
      }, 2000);
    }
  }

  getAvailableQubits(column: number): number[] {
    if (!this.circuit) return [];

    const available: number[] = [];
    const qubitsLength = this.circuit.qubits.length;
    const ownedTxId = (this.reassigningPlacedGateContext && column === this.reassigningPlacedGateContext.sourceColumn)
      ? this.reassigningPlacedGateContext.transactionId
      : null;

    for (let i = 0; i < qubitsLength; i++) {
      const gate = this.circuit.qubits[i].gates[column];

      if (gate && (gate.name === 'I' || (ownedTxId && (gate as any).transactionId === ownedTxId))) {
        available.push(i);
      }
    }

    return available;
  }


  selectedColumn: number | null = null;

  openPlacementChoice(startQubit: number, column: number) {
    this.closePlacedGateMenu();
    if (this.movingPlacedGateContext) {
      this.completeMovePlacedGate(startQubit, column);
      return;
    }
    if (!this.selectedGate) return;

    if ((this.selectedGate as any).isDslGeneric && !(this.selectedGate as any).isTemporal) {
      this.editingPlacedGateContext = null;
      this.currentStartQubit = startQubit;
      this.currentColumn = column;
      this.openDslGatePlacementModal(this.selectedGate);
      return;
    }

    const requiredQubits = this.selectedGate.qubits || 1;
    const circuitLength = this.circuit!.qubits.length;

    if (startQubit + requiredQubits > circuitLength) {
      const requiredTotal = startQubit + requiredQubits;
      if (this.qubitsConfiguration) {
        this.qubitsConfiguration.qubits = requiredTotal;
        this.qubitsConfiguration.matrix = Array.from({ length: requiredTotal }, (_, i) => i);
      }
      this.circuit!.resizeTo(requiredTotal);
    }

    if (this.selectedGate.qubits === 1) {
      this.placeGate(startQubit, column);
      return;
    }

    this.currentStartQubit = startQubit;
    this.currentColumn = column;
    this.showPlacementChoiceModal = true;
  }

  placeConsecutiveGate() {
    if (this.currentStartQubit === null || this.currentColumn === null || !this.selectedGate) return;

    const startQ = this.currentStartQubit;
    const col = this.currentColumn;

    console.log("Placing gate at qubit:", startQ, "column:", col);
    this.placeGate(startQ, col);

    this.showPlacementChoiceModal = false;
    this.currentStartQubit = null;
    this.currentColumn = null;
  }

  openQubitSelectionModal(column: number) {
    if (!this.selectedGate) return;

    this.pendingColumn = column;
    this.selectedQubitsForGate = [];

    this.showPlacementChoiceModal = false;
    this.showGatePlacementModal = true;
  }

  cancelChoice() {
    this.showPlacementChoiceModal = false;
    this.currentStartQubit = null;
    this.currentColumn = null;
  }

  isGridExpanded: boolean = false;

  toggleCircuitView() {
    this.isGridExpanded = !this.isGridExpanded;
  }

  hasGatesOnGrid(): boolean {
    if (this.gateRegistry && this.gateRegistry.length > 0) {
      return true;
    }
    if (!this.circuit || !this.circuit.qubits) return false;
    for (const q of this.circuit.qubits) {
      if (q && q.gates) {
        for (const g of q.gates) {
          if (g && g.name && g.name !== 'I') {
            return true;
          }
        }
      }
    }
    return false;
  }

  clearGrid(): void {
    this.closePlacedGateMenu();
    this.cancelMovePlacedGate();
    if (!this.hasGatesOnGrid() || !this.circuit || !this.circuit.qubits) {
      return;
    }

    for (let i = 0; i < this.circuit.qubits.length; i++) {
      for (let j = 0; j < this.circuit.columns; j++) {
        const gate = new EdGate('I', 1);
        gate.columnIndex = j;
        this.circuit.qubits[i].gates[j] = gate;
      }
    }

    if (this.qubitsConfiguration && this.circuit.qubits.length > this.qubitsConfiguration.qubits) {
      this.circuit.resizeTo(this.qubitsConfiguration.qubits);
    }

    this.gateRegistry = [];
    this.selectedGate = undefined;
    this.currentStartQubit = null;
    this.currentColumn = null;
    this.selectedQubitsForGate = [];

    this.generateCode();

    if (this.selectedProjectId) {
      this.isCircuitModified = true;
    }

    this.saveState();

    this.mensajeTemporal2 = 'Circuit grid cleared';
    setTimeout(() => {
      this.mensajeTemporal2 = '';
    }, 2500);
  }


  showFloatingCircuit: boolean = false;

  floatingCircuitWidth: string = '1000px';
  floatingCircuitHeight: string = '600px';
  floatingCircuitTop: string = '50px';
  floatingCircuitLeft: string = '50px';


  openFloatingCircuit() {
    this.showFloatingCircuit = true;
  }

  closeFloatingCircuit() {
    this.showFloatingCircuit = false;
  }

  public baseZIndex: number = 1000;

  private currentMaxZIndex: number = this.baseZIndex;

  getNewZIndex(): number {
    this.currentMaxZIndex++;
    return this.currentMaxZIndex;
  }

  saveState() {
    if (this.circuit) {
      localStorage.setItem(this.LOCAL_STORAGE_KEYS.CIRCUIT, JSON.stringify(this.circuit));
    } else {
      localStorage.removeItem(this.LOCAL_STORAGE_KEYS.CIRCUIT);
    }

    if (this.selectedQubitsConfigurationName) {
      localStorage.setItem(this.LOCAL_STORAGE_KEYS.QUBITS_CONFIG_NAME, this.selectedQubitsConfigurationName);
    } else {
      localStorage.removeItem(this.LOCAL_STORAGE_KEYS.QUBITS_CONFIG_NAME);
    }

    localStorage.setItem(this.LOCAL_STORAGE_KEYS.GATE_REGISTRY, JSON.stringify(this.gateRegistry));

    if (this.manager.selectedTemplate) {
      localStorage.setItem(this.LOCAL_STORAGE_KEYS.SELECTED_TEMPLATE_FILENAME, this.manager.selectedTemplate.fileName);
    } else {
      localStorage.removeItem(this.LOCAL_STORAGE_KEYS.SELECTED_TEMPLATE_FILENAME);
    }

    this.checkForChanges();
  }



  openSaveProjectModal() {
    this.saveError = '';
    this.mostrarModalGuardarProyecto = true;
  }

  cancelarSaveModal() {
    this.mostrarModalGuardarProyecto = false;
    this.saveError = '';
    this.circuitName = '';
  }

  confirmarGuardarProyecto() {
    if (!this.circuitName || this.circuitName.trim().length === 0) {
      this.saveError = "The project name is mandatory.";
      return;
    }
    this.mostrarModalGuardarProyecto = false;
    this.guardarProyecto();
  }

  async guardarProyecto() {
    if (!this.circuit) return;

    let idCircuit: string;
    const isUpdate = this.applyChanges === true;
    const projectCreatedBy = (isUpdate && this.projectCreator)
      ? this.projectCreator
      : ((this.gateAuthor || '').trim() || this.userEmail || '');

    if (this.applyChanges === true) {
      idCircuit = this.selectedProjectId;
      this.applyChanges = false;
    } else {
      idCircuit = crypto.randomUUID();
    }

    try {
      this.mensajeTemporal2 = "Generating code and quirk...";
      await firstValueFrom(this.generateCode());
      this.mensajeTemporal2 = "";
    } catch (e) {
      console.error("Error generating code before save:", e);
      this.mensajeTemporal2 = "";
      alert("Error generating code before saving project.");
      return;
    }

    const gatesPayload = this.gateRegistry.map(g => ({
      id: g.id,
      column: g.column,
      name: g.name,
      qubits: g.qubits,
      parentQubit: g.parentQubit,
      transactionId: g.transactionId
    }));

    const generatorData = {
      "type": "EDITOR",
      "columns": this.circuit.columns,
      "gates": gatesPayload
    };

    const editorState = {
      columns: this.circuit.columns,
      qubitsCount: this.circuit.qubits.length,
      gateRegistry: this.gateRegistry,
      qubitsConfigName: this.selectedQubitsConfigurationName,
      createdBy: projectCreatedBy || undefined
    };

    const serializedState = JSON.stringify(editorState);
    const codeWithState = (this.code || "") + "\n\n# --- EDITOR_STATE_BEGIN ---\n# " + serializedState + "\n# --- EDITOR_STATE_END ---";

    const qubitsArray = Array.from({ length: this.circuit.qubits.length }, (_, i) => i);
    const qubitsString = qubitsArray.join(',');

    const qProgram: QProgram = {
      id: idCircuit,
      qubits: this.circuit.qubits.length,
      expressions: [],
      shots: 1024,
      generator: generatorData,
      qcodes: [{ platform: "AerSimulator", code: codeWithState }],
      qCircuit: {
        id: idCircuit,
        qbits: this.circuit.qubits.length,
        quirkCode: this.responseReceived?.QUIRK || { cols: [] }
      }
    };

    let notesPayload: any[] = [];
    const allNotesSaved = localStorage.getItem('project_notes');

    if (allNotesSaved) {
      try {
        const allNotes = JSON.parse(allNotesSaved);

        notesPayload = allNotes
          .filter((n: any) => n.type.toLowerCase() === this.tipoLocal.toLowerCase())
          .map((n: any, index: number) => ({
            //id: `note_${Date.now()}_${index}`,
            id: crypto.randomUUID(),
            title: n.title,
            text: n.text,
            type: n.type,
            timestamp: n.timestamp
          }));

      } catch (e) {
        console.error("Error procesando las notas del localStorage", e);
      }
    }

    const projectDtoForMapping: any = {
      id: idCircuit,
      name: this.circuitName,
      qProgram: qProgram,
      userEmail: this.userEmail,
      createdBy: projectCreatedBy || undefined,

      mutantCycles: [],
      testSuite: null,
      projectNotes: notesPayload
    };

    const finalPayload: FinalPayload = {
      circuit: projectDtoForMapping,
      user: { id: this.userEmail }
    };

    console.log('Objeto JSON a guardar (EDITOR):', JSON.stringify(finalPayload, null, 2));

    this.projectService.saveProject(finalPayload).subscribe({
      next: () => {
        this.selectedProjectId = idCircuit;
        this.projectCreator = projectCreatedBy || null;
        this.lastSavedCircuitState = this.captureCircuitState();
        this.isCircuitModified = false;

        this.mensajeTemporal2 = `Project "${this.circuitName}" saved successfully!`;
        setTimeout(() => this.mensajeTemporal2 = '', 3000);
        this.loadProjectNames();
      },
      error: (err) => {
        console.error('Error saving project:', err);
        alert('Error saving project (Code 400). Check console.');
      }
    });
  }

  getAuthRequestBody(projectId?: string): any {
    const instanceId = window.crypto.randomUUID();
    const body: any = {
      email: this.userEmail,
      instanceId: instanceId
    };
    if (projectId) body.projectId = projectId;
    return body;
  }

  loadProjectNames() {
    if (this.userEmail) {
      this.projectService.getProjectsName(this.getAuthRequestBody()).subscribe({
        next: (data: ProjectListItem[]) => {
          this.projectList = data.filter(p => p.type === this.EDITOR_GENERATOR_FQCN);
          console.log("Editor projects loaded:", this.projectList);
        },
        error: (err) => console.error('Error loading projects:', err)
      });
    }
  }

  onProjectSelected() {
    if (!this.selectedProjectId) return;

    this.projectService.getProject(this.getAuthRequestBody(this.selectedProjectId)).subscribe({
      next: (project: StoredProject) => {
        this.mensajeTemporal2 = `Loading "${project.name}"...`;
        setTimeout(() => {
          this.mensajeTemporal2 = '';
          this.loadProjectDataToComponent(project);
          //location.reload();
        }, 1000);

      },
      error: (err) => {
        console.error('Error loading project:', err);
        alert('Error loading project details.');
      }
    });
  }

  loadProjectDataToComponent(project: StoredProject) {
    if (!project || !project.qProgram) {
      console.error("Invalid project structure: qProgram missing");
      return;
    }

    const qProgramAny = project.qProgram as any;
    const qcodesList = qProgramAny.QCodes || qProgramAny.qCodes || qProgramAny.qcodes || [];

    if (!qcodesList || qcodesList.length === 0) {
      console.error("Invalid project structure: No QCodes found");
      alert("Error: The loaded project has no code associated.");
      return;
    }

    this.circuitName = project.name;
    const fullCode = qcodesList[0].code;

    localStorage.setItem('selectedProjectId_editor', project.id);

    const incomingNotes = project.projectNotes || project.projectNotes;

    if (incomingNotes && Array.isArray(incomingNotes)) {

      const newNotes = incomingNotes.map((n: any) => ({
        title: n.title,
        text: n.text,
        type: n.type,
        timestamp: n.timestamp
      }));

      const storedNotesStr = localStorage.getItem('project_notes');
      let existingNotes: any[] = [];

      if (storedNotesStr) {
        try {
          existingNotes = JSON.parse(storedNotesStr);
        } catch (e) {
          console.error("Error parsing existing notes", e);
          existingNotes = [];
        }
      }

      const notesToKeep = existingNotes.filter((n: any) =>
        (n.type || '').toLowerCase() !== this.tipoLocal.toLowerCase()
      );

      const finalNotesList = [...notesToKeep, ...newNotes];

      localStorage.setItem('project_notes', JSON.stringify(finalNotesList));

      console.log(`Notes updated. Total: ${finalNotesList.length}. Loaded ${newNotes.length} for ${this.tipoLocal}.`);

    } else {

      /* const storedNotesStr = localStorage.getItem('project_notes');
      if (storedNotesStr) {
          const existingNotes = JSON.parse(storedNotesStr);
          const notesToKeep = existingNotes.filter((n: any) => 
              (n.type || '').toLowerCase() !== this.tipoLocal.toLowerCase()
          );
          localStorage.setItem('project_notes', JSON.stringify(notesToKeep));
      }
      */
    }

    const stateRegex = /# --- EDITOR_STATE_BEGIN ---\n# (.*)\n# --- EDITOR_STATE_END ---/;
    const match = fullCode.match(stateRegex);

    if (match && match[1]) {
      try {
        const editorState = JSON.parse(match[1]);
        this.projectCreator = editorState.createdBy || null;

        const stateToSave = JSON.stringify({
          columns: editorState.columns,
          qubitsCount: editorState.qubitsCount,
          gateRegistry: editorState.gateRegistry,
          qubitsConfigName: editorState.qubitsConfigName,
          selectedTemplateFileName: this.manager.selectedTemplate?.fileName,
          currentNotes: this.captureNotesState()
        });
        this.lastSavedCircuitState = stateToSave;
        this.isCircuitModified = false;

        if (editorState.qubitsConfigName) {
          this.qubitsConfigurationService.getQubitsConfiguration(editorState.qubitsConfigName).subscribe({
            next: (config) => {
              this.qubitsConfiguration = new QubitsConfiguration();
              this.qubitsConfiguration.name = config.name;
              this.qubitsConfiguration.matrix = config.matrix;
              this.qubitsConfiguration.qubits = config.qubits;

              this.selectedQubitsConfigurationName = config.name;

              this.circuit = new EdCircuit();
              this.circuit.name = this.circuitName;
              this.circuit.columns = editorState.columns || 10;

              this.circuit.resizeTo(editorState.qubitsCount);

              this.gateRegistry = editorState.gateRegistry || [];

              setTimeout(() => {
                this.restoreGatesFromRegistry();
              }, 100);

              this.code = fullCode.replace(stateRegex, '').trim();

              this.saveState();
              this.mensajeTemporal2 = this.projectCreator
                ? `Project "${project.name}" (by ${this.projectCreator}) loaded!`
                : `Project "${project.name}" loaded!`;
              setTimeout(() => this.mensajeTemporal2 = '', 2000);
            },
            error: (err) => {
              console.error("Error loading qubit config:", err);
              alert("Error loading qubit configuration for this project.");
            }
          });
        }
      } catch (e) {
        console.error("Error parsing editor state:", e);
        alert("Error restoring circuit state. The file might be corrupted.");
        this.code = fullCode;
      }
    } else {
      this.lastSavedCircuitState = '';
      this.isCircuitModified = true;

      this.code = fullCode;
      alert("Project loaded (Code only). Circuit layout could not be restored.");
    }
  }

  private captureCircuitState(): string {
    if (!this.circuit || !this.qubitsConfiguration) return '';

    const state = {
      columns: this.circuit.columns,
      qubitsCount: this.circuit.qubits.length,
      gateRegistry: this.gateRegistry,
      qubitsConfigName: this.selectedQubitsConfigurationName,
      selectedTemplateFileName: this.manager.selectedTemplate?.fileName,
      currentNotes: this.captureNotesState()
    };
    return JSON.stringify(state);
  }

  private checkForChanges() {
    if (!this.lastSavedCircuitState) {
      this.isCircuitModified = true;
      return;
    }
    const currentState = this.captureCircuitState();
    this.isCircuitModified = currentState !== this.lastSavedCircuitState;
  }

  openDeleteProjectModal() {
    if (!this.selectedProjectId) return;
    this.showDeleteProjectModal = true;
  }

  cancelDeleteProject() {
    this.showDeleteProjectModal = false;
  }

  confirmDeleteProject() {
    if (!this.selectedProjectId) return;

    const projectIdToDelete = this.selectedProjectId;

    const requestBody = { projectId: projectIdToDelete };

    this.projectService.deleteProject(requestBody).subscribe({
      next: () => {
        this.mensajeTemporal2 = `Project "${this.circuitName}" deleted successfully!`;
        setTimeout(() => this.mensajeTemporal2 = '', 3000);

        this.showDeleteProjectModal = false;
        this.selectedProjectId = '';
        this.projectCreator = null;
        this.circuitName = '';
        this.lastSavedCircuitState = '';
        this.isCircuitModified = false;

        if (this.qubitsConfiguration) {
          this.circuit = new EdCircuit()
          this.circuit.columns = 10
          this.circuit.resizeTo(this.qubitsConfiguration.qubits)
          this.gateRegistry = [];
          this.saveState();
        }
        localStorage.removeItem('selectedProjectId_editor');
        this.loadProjectNames();
      },
      error: (err: any) => {
        console.error('Error deleting project:', err);
        alert('Error deleting project. Check console.');
        this.showDeleteProjectModal = false;
      }
    });
  }

  applyChanges: boolean = false;
  /** Creator of the currently loaded/saved project (kept on Update). */
  projectCreator: string | null = null;

  openApplyChangesModal() {
    this.showApplyChangesModal = true;
  }

  cancelApplyChanges() {
    this.showApplyChangesModal = false;
  }

  confirmApplyChanges() {
    this.showApplyChangesModal = false;
    this.circuitName = this.circuitName || '';
    this.applyChanges = true;
    this.guardarProyecto();
  }

  openSaveAsNewModal() {
    this.saveError = '';
    //this.selectedProjectId = ''; 
    this.circuitName = this.circuitName || 'New Project';
    this.mostrarModalGuardarProyecto = true;
  }

  private captureNotesState(): string {
    const allNotesStr = localStorage.getItem('project_notes');
    if (!allNotesStr) return '[]';

    try {
      const allNotes = JSON.parse(allNotesStr);
      const editorNotes = allNotes
        .filter((n: any) => (n.type || '').toLowerCase() === this.tipoLocal.toLowerCase())
        .map((n: any) => ({
          title: n.title,
          text: n.text,
          type: n.type,
        }));
      editorNotes.sort((a: any, b: any) => (a.title + a.text).localeCompare(b.title + b.text));

      return JSON.stringify(editorNotes);
    } catch (e) {
      console.error("Error capturing notes state:", e);
      return '[]';
    }
  }

  checkNotesChangeAndClose(event: any) {
    this.mostrarNotasModal = false;

    if (this.selectedProjectId) {
      this.checkForChanges();

      if (this.isCircuitModified) {
        this.mensajeTemporal = 'Notes changed, save required.';
        setTimeout(() => this.mensajeTemporal = '', 2000);
      }
    }
  }

  toggleHelp() {
    this.showHelp = !this.showHelp;
  }

  // --- MÉTODOS QUANTUM COMPONENT DSL ---

  showDslInlineHelp: boolean = false;

  toggleDslInlineHelp(tab: 'overview' | 'template' | 'dsl' | 'code' | 'metadata' = 'overview') {
    if (this.showDslInlineHelp && this.dslHelpActiveTab === tab) {
      this.showDslInlineHelp = false;
    } else {
      this.dslHelpActiveTab = tab;
      this.showDslInlineHelp = true;
    }
  }

  closeDslInlineHelp() {
    this.showDslInlineHelp = false;
  }

  setDslHelpTab(tab: 'overview' | 'template' | 'dsl' | 'code' | 'metadata') {
    this.dslHelpActiveTab = tab;
  }

  closeDslModal() {
    this.mostrarModalDsl = false;
    this.showDslInlineHelp = false;
  }

  openDslModal() {
    this.dslEditingCreator = null;
    this.mostrarModalDsl = true;
    this.showDslInlineHelp = false;
    this.dslEditorTab = 'dsl';
    this.dslPaletteCategory = 'common';
    this.dslBasicSubCategory = 'all';
    this.showDslCodePreview = false;
    this.dslCursorStart = null;
    this.dslCursorEnd = null;
    this.loadDslTokenUsage();
    this.refreshDslTemplates();
    this.onDslTemplateChange('custom');
  }

  getDslTokenForGate(gate: EdGate): string {
    return this.dslService.getDefaultCallToken(gate, this.getAllDbGates());
  }

  get filteredDslBasicGates(): EdGate[] {
    const all = this.basicGates || [];
    if (this.dslBasicSubCategory === 'all') {
      return all;
    }
    return all.filter(g => this.classifyBasicGateSubCategory(g) === this.dslBasicSubCategory);
  }

  private classifyBasicGateSubCategory(gate: EdGate): 'half' | 'quarter' | 'eighth' | 'controlled' | 'rotations' | 'library' | 'measurement' {
    const name = (gate?.name || '').trim();
    const desc = (gate?.description || '').toLowerCase();
    const code = (gate?.code || '').toLowerCase();
    if (code.includes('.measure(') || code.includes('.to_instruction(') || desc.includes('measure')) {
      return 'measurement';
    }
    if ((code.includes('qiskit.circuit.library') && !code.includes('.control(')) || desc.includes('fourier') || desc.includes('transform')) {
      return 'library';
    }
    if (/\bcontrols?\b/.test(code) || code.includes('.control(') || /\.(cx|cy|cz|ch|ccx|mcx|mcp|mcrz|cry|crx|crz|cp|swap|cswap)\s*\(/.test(code) || desc.includes('controlled') || desc.includes('toffoli') || desc.includes('fredkin')) {
      return 'controlled';
    }
    if (/\btheta\b/.test(code) || desc.includes('rotation') || desc.includes('phase p(')) {
      return 'rotations';
    }
    if (gate?.qubits && gate.qubits >= 2) {
      return 'controlled';
    }
    if (name.includes('¼') || desc.includes('eighth') || code.includes('.t(') || code.includes('.tdg(')) {
      return 'eighth';
    }
    if (name.includes('½') || desc.includes('quarter') || code.includes('.s(') || code.includes('.sdg(') || code.includes('.sx(') || code.includes('.sxdg(')) {
      return 'quarter';
    }
    return 'half';
  }

  get dslGenericGatesForPalette(): EdGate[] {
    const currentEditing = (this.newDslGateName || '').trim().toLowerCase();
    return (this.dslGenericGates || []).filter(g => {
      const name = (g?.name || '').trim();
      if (!name || name === '0') return false;
      if (currentEditing && name.toLowerCase() === currentEditing) return false;
      return true;
    });
  }

  get commonDslTokens(): Array<{
    token: string;
    label: string;
    category: 'control' | 'basic' | 'block';
    count: number;
    lastUsed: number;
  }> {
    if (!this.dslTokenUsageList || this.dslTokenUsageList.length === 0) {
      this.initDefaultDslTokenUsage();
    }
    const list = [...this.dslTokenUsageList];
    if (this.dslCommonFilterMode === 'most_used') {
      list.sort((a, b) => (b.count !== a.count ? b.count - a.count : b.lastUsed - a.lastUsed));
    } else {
      list.sort((a, b) => (b.lastUsed !== a.lastUsed ? b.lastUsed - a.lastUsed : b.count - a.count));
    }
    return list.slice(0, 16);
  }

  setDslCommonFilterMode(mode: 'most_used' | 'recent') {
    this.dslCommonFilterMode = mode;
  }

  loadDslTokenUsage() {
    try {
      const raw = localStorage.getItem('quco_dsl_token_usage');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          let migrated = false;
          const merged = new Map<string, any>();
          for (const rawItem of parsed) {
            if (!rawItem?.token || rawItem.token.trim().startsWith('if(')) continue;
            const isLegacyTensor = rawItem.token.trim() === '⊗' || rawItem.label === '⊗';
            const item = isLegacyTensor
              ? { ...rawItem, token: ' & ', label: '&', category: 'control' }
              : rawItem;
            if (isLegacyTensor) migrated = true;
            const key = item.token.trim();
            const prev = merged.get(key);
            if (prev) {
              prev.count += item.count || 0;
              prev.lastUsed = Math.max(prev.lastUsed || 0, item.lastUsed || 0);
              migrated = true;
            } else {
              merged.set(key, { ...item });
            }
          }
          this.dslTokenUsageList = Array.from(merged.values());
          if (migrated) {
            this.saveDslTokenUsage();
          }
          return;
        }
      }
    } catch (e) {
      console.warn('Error reading quco_dsl_token_usage from localStorage', e);
    }
    this.initDefaultDslTokenUsage();
  }

  initDefaultDslTokenUsage() {
    const now = Date.now();
    const items: Array<{
      token: string;
      label: string;
      category: 'control' | 'basic' | 'block';
      count: number;
      lastUsed: number;
    }> = [
        { token: ' · ', label: '·', category: 'control', count: 1, lastUsed: now },
        { token: '[ ]{k}', label: '[ ]{k}', category: 'control', count: 1, lastUsed: now - 1000 }
      ];

    let offset = 2000;
    for (const bg of (this.basicGates || []).slice(0, 5)) {
      const tok = this.getDslTokenForGate(bg);
      if (tok) {
        items.push({ token: tok, label: tok, category: 'basic', count: 1, lastUsed: now - offset });
        offset += 1000;
      }
    }
    for (const dg of (this.dslGenericGates || []).slice(0, 3)) {
      if (dg.name === '0') continue;
      const tok = this.getDslTokenForGate(dg);
      if (tok) {
        items.push({ token: tok, label: tok, category: 'block', count: 1, lastUsed: now - offset });
        offset += 1000;
      }
    }

    this.dslTokenUsageList = items;
    this.saveDslTokenUsage();
  }

  saveDslTokenUsage() {
    try {
      localStorage.setItem('quco_dsl_token_usage', JSON.stringify(this.dslTokenUsageList));
    } catch (e) {
      console.warn('Error saving quco_dsl_token_usage', e);
    }
  }

  resetDslTokenUsage() {
    this.initDefaultDslTokenUsage();
  }

  recordDslTokenUsage(token: string) {
    if (!token) return;
    const norm = token.trim();
    if (!this.dslTokenUsageList || this.dslTokenUsageList.length === 0) {
      this.initDefaultDslTokenUsage();
    }

    const existing = this.dslTokenUsageList.find(t => t.token.trim() === norm);
    if (existing) {
      existing.count += 1;
      existing.lastUsed = Date.now();
    } else {
      this.dslTokenUsageList.push({
        token,
        label: this.getDslTokenLabel(token),
        category: this.getDslTokenCategory(token),
        count: 1,
        lastUsed: Date.now()
      });
    }
    this.saveDslTokenUsage();
  }

  getDslTokenCategory(token: string): 'control' | 'basic' | 'block' {
    const t = token.trim();
    if (t === '·' || t === '&' || t.startsWith('@') || t.startsWith('[ ]')) {
      return 'control';
    }
    const baseName = t.split('(')[0].trim().toLowerCase();
    if ((this.dslGenericGates || []).some(g => (g.name || '').toLowerCase() === baseName)) {
      return 'block';
    }
    return 'basic';
  }

  getDslTokenLabel(token: string): string {
    const t = token.trim();
    if (t === '·') return '·';
    if (t === '&') return '&';
    if (t.startsWith('@')) return t;
    if (t.startsWith('[ ]{k}')) return '[ ]{k}';
    return t;
  }

  recordTokensFromExpression(expr: string) {
    if (!expr) return;
    if (expr.includes('·') || expr.includes('*')) {
      this.recordDslTokenUsage(' · ');
    }
    if (expr.includes('&') || expr.includes('||')) {
      this.recordDslTokenUsage(' & ');
    }
    if (expr.includes('@')) {
      this.recordDslTokenUsage(' @ [0, 1]');
    }
    if (/\[.*?\]\s*\{.*?\}/.test(expr)) {
      this.recordDslTokenUsage('[ ]{k}');
    }
    const callRegex = /([A-Za-z0-9_√†⁻¹½¼^]+)\s*\((.*?)\)/g;
    let match;
    while ((match = callRegex.exec(expr)) !== null) {
      const token = this.resolveCanonicalToken(match[1]);
      if (token) {
        this.recordDslTokenUsage(token);
      }
    }
  }

  resolveCanonicalToken(name: string): string {
    const clean = name.trim().toLowerCase();
    const dbGeneric = (this.dslGenericGates || []).find(g => (g.name || '').toLowerCase() === clean);
    if (dbGeneric) {
      return this.getDslTokenForGate(dbGeneric);
    }
    const dbBasic = (this.basicGates || []).find(g => (g.name || '').toLowerCase() === clean);
    if (dbBasic) {
      return this.getDslTokenForGate(dbBasic);
    }
    return `${name.trim()}(n)`;
  }

  setDslEditorTab(tab: 'dsl' | 'code') {
    this.dslEditorTab = tab;
  }

  setDslPaletteCategory(cat: 'common' | 'control' | 'basic' | 'blocks') {
    this.dslPaletteCategory = cat;
  }

  setDslBasicSubCategory(sub: 'all' | 'half' | 'quarter' | 'eighth' | 'controlled' | 'rotations' | 'library' | 'measurement') {
    this.dslBasicSubCategory = sub;
  }

  toggleDslCodePreview() {
    this.showDslCodePreview = !this.showDslCodePreview;
  }

  onDslTemplateChange(templateId: string) {
    this.selectedDslTemplateId = templateId;
    const template = this.dslGateTemplates.find(t => t.id === templateId);
    if (template) {
      this.newDslGateName = template.gateName;
      this.newDslGateDesc = template.description;
      this.newDslGateExpression = template.expression;
      this.dslCursorStart = null;
      this.dslCursorEnd = null;
      this.regenerateDslGateCode();
    }
  }

  onDslNameChange() {
    if (this.newDslGateName && this.newDslGateExpression && this.newDslGateExpression.includes('=')) {
      const parts = this.newDslGateExpression.split('=');
      if (parts.length === 2) {
        this.newDslGateExpression = `${this.newDslGateName.trim()} = ${parts[1].trim()}`;
      }
    }
    if (this.newDslGateExpression && this.newDslGateExpression.trim()) {
      this.regenerateDslGateCode();
    }
  }

  onDslExpressionChange() {
    if (this.isSyncingDsl) return;
    this.isSyncingDsl = true;
    try {
      this.regenerateDslGateCode();
    } finally {
      this.isSyncingDsl = false;
    }
  }

  /**
   * Tab in the Python code box inserts 4 spaces instead of moving the focus.
   * With several lines selected, Tab indents them and Shift+Tab removes up to 4 leading spaces.
   */
  onPythonCodeTab(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    const ta = event.target as HTMLTextAreaElement;
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const INDENT = '    ';

    let newValue: string;
    let newStart: number;
    let newEnd: number;

    const multiLine = value.substring(start, end).includes('\n');
    if (!event.shiftKey && !multiLine) {
      newValue = value.substring(0, start) + INDENT + value.substring(end);
      newStart = newEnd = start + INDENT.length;
    } else {
      // Work on whole lines touched by the selection
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const block = value.substring(lineStart, end);
      const lines = block.split('\n');
      let firstDelta = 0;
      let totalDelta = 0;
      const changed = lines.map((line, i) => {
        if (event.shiftKey) {
          const removed = line.match(/^ {1,4}/)?.[0].length ?? (line.startsWith('\t') ? 1 : 0);
          if (i === 0) firstDelta = -Math.min(removed, start - lineStart);
          totalDelta -= removed;
          return line.substring(removed);
        }
        if (i === 0) firstDelta = INDENT.length;
        totalDelta += INDENT.length;
        return INDENT + line;
      });
      newValue = value.substring(0, lineStart) + changed.join('\n') + value.substring(end);
      newStart = Math.max(lineStart, start + firstDelta);
      newEnd = Math.max(newStart, end + totalDelta);
    }

    ta.value = newValue;
    ta.setSelectionRange(newStart, newEnd);
    this.newDslGateCode = newValue;
    this.onDslCodeChange();
  }

  /** Double-click on the empty Python code box of "Create generic gate" inserts a skeleton function. */
  insertGenericGateCodeSkeleton(): void {
    if ((this.newDslGateCode || '').trim()) return;
    const raw = (this.newDslGateName || '').trim();
    const safe = raw.replace(/[^A-Za-z0-9_]/g, '_') || 'NAME';
    const label = raw || 'X';
    this.newDslGateCode =
      `def get${safe}(n=4) :\n` +
      `    U = QuantumCircuit(n, name="${label.replace(/"/g, '\\"')}")\n` +
      `    # Write the code here\n` +
      `    return U.to_gate()\n`;
    this.onDslCodeChange();
  }

  onDslCodeChange() {
    if (this.isSyncingDsl) return;
    this.isSyncingDsl = true;
    try {
      if (!this.newDslGateCode || !this.newDslGateCode.trim()) {
        this.newDslGateExpression = '';
        this.dslCompileError = '';
        return;
      }
      const decompiled = this.dslService.decompilePythonToDsl(this.newDslGateCode, this.getAllDbGates());
      if (decompiled?.expression) {
        this.newDslGateExpression = decompiled.expression;
        this.dslCompileError = '';
      }
      if (decompiled?.gateName && decompiled.gateName !== 'CustomGate' && decompiled.gateName !== '0') {
        this.newDslGateName = decompiled.gateName;
      }
    } catch {
      // Ignore transient syntax issues while user edits Python directly
    } finally {
      this.isSyncingDsl = false;
    }
  }

  updateDslCursor(event: Event): void {
    const el = event.target as HTMLTextAreaElement | null;
    if (!el) return;
    this.dslCursorStart = typeof el.selectionStart === 'number' ? el.selectionStart : null;
    this.dslCursorEnd = typeof el.selectionEnd === 'number' ? el.selectionEnd : this.dslCursorStart;
  }

  insertDslToken(token: string) {
    this.recordDslTokenUsage(token);
    const expr = this.newDslGateExpression || '';
    const el = this.dslExprInput?.nativeElement;

    const rawStart = this.dslCursorStart !== null
      ? this.dslCursorStart
      : (el && typeof el.selectionStart === 'number' && document.activeElement === el ? el.selectionStart : expr.length);
    const rawEnd = this.dslCursorEnd !== null
      ? this.dslCursorEnd
      : (el && typeof el.selectionEnd === 'number' && document.activeElement === el ? el.selectionEnd : rawStart);

    const start = Math.max(0, Math.min(expr.length, rawStart));
    const end = Math.max(start, Math.min(expr.length, rawEnd));

    const before = expr.slice(0, start);
    const selected = expr.slice(start, end);
    const after = expr.slice(end);
    const beforeTrimmed = before.trimEnd();
    const afterTrimmed = after.trimStart();

    let nextExpr = expr;
    let nextCursor = end;

    if (token === ' · ' || token === ' & ') {
      if (beforeTrimmed && !/[·&=\[(]$/.test(beforeTrimmed)) {
        const prefix = beforeTrimmed;
        const suffix = afterTrimmed;
        nextExpr = `${prefix}${token}${suffix}`;
        nextCursor = prefix.length + token.length;
      } else {
        nextCursor = start;
      }
    } else if (token.trim().startsWith('@')) {
      if (beforeTrimmed && !/[·&=\[(]$/.test(beforeTrimmed)) {
        const cleanToken = ' ' + token.trim();
        const needsSpaceAfter = afterTrimmed.length > 0 && !/^[\s\]\)\}·&,]/.test(afterTrimmed);
        nextExpr = `${beforeTrimmed}${cleanToken}${needsSpaceAfter ? ' ' : (after.startsWith(' ') ? ' ' : '')}${afterTrimmed}`;
        nextCursor = beforeTrimmed.length + cleanToken.length;
      } else {
        nextCursor = start;
      }
    } else if (token.startsWith('[ ]{k}')) {
      const needsDotBefore = beforeTrimmed.length > 0 && !/[·&=\[(]$/.test(beforeTrimmed);
      const baseBefore = needsDotBefore ? beforeTrimmed : before;
      const prefix = needsDotBefore
        ? ' · '
        : (beforeTrimmed.length > 0 && !before.endsWith(' ') ? ' ' : '');
      const needsDotAfter = afterTrimmed.length > 0 && !/^[\]\)\}·&|,@{]/.test(afterTrimmed);
      const needsSpaceBeforeOp = !needsDotAfter && afterTrimmed.length > 0 && /^[·&|@]/.test(afterTrimmed) && !after.startsWith(' ');
      const baseAfter = needsDotAfter ? afterTrimmed : after;
      const suffix = needsDotAfter ? ' · ' : (needsSpaceBeforeOp ? ' ' : '');

      if (selected.trim().length > 0) {
        const wrapped = `[ ${selected.trim()} ]{k}`;
        nextExpr = `${baseBefore}${prefix}${wrapped}${suffix}${baseAfter}`;
        nextCursor = baseBefore.length + prefix.length + wrapped.length;
      } else {
        nextExpr = `${baseBefore}${prefix}[ ]{k}${suffix}${baseAfter}`;
        // Place cursor right inside `[ | ]{k}` so the next clicked gate lands inside the loop
        nextCursor = baseBefore.length + prefix.length + 1;
      }
    } else {
      const needsDotBefore = beforeTrimmed.length > 0 && !/[·&=\[(,]$/.test(beforeTrimmed);
      const baseBefore = needsDotBefore ? beforeTrimmed : before;
      const prefix = needsDotBefore
        ? ' · '
        : (beforeTrimmed.length > 0 && !before.endsWith(' ') ? ' ' : '');
      const needsDotAfter = afterTrimmed.length > 0 && !/^[\]\)\}·&|,@{]/.test(afterTrimmed);
      const needsSpaceBeforeOp = !needsDotAfter && afterTrimmed.length > 0 && /^[·&|@]/.test(afterTrimmed) && !after.startsWith(' ');
      const baseAfter = needsDotAfter ? afterTrimmed : after;
      const suffix = needsDotAfter ? ' · ' : (needsSpaceBeforeOp ? ' ' : '');

      nextExpr = `${baseBefore}${prefix}${token}${suffix}${baseAfter}`;
      nextCursor = baseBefore.length + prefix.length + token.length;
    }

    this.newDslGateExpression = nextExpr;
    this.dslCursorStart = nextCursor;
    this.dslCursorEnd = nextCursor;
    this.onDslExpressionChange();

    if (el) {
      setTimeout(() => {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }, 0);
    }
  }

  regenerateDslGateCode() {
    this.dslCompileError = '';
    try {
      if (!this.newDslGateExpression || !this.newDslGateExpression.trim()) {
        this.newDslGateCode = '';
        return;
      }
      this.newDslGateCode = this.dslService.generateGenericGateCode(
        this.newDslGateExpression,
        this.newDslGateName,
        this.getAllDbGates()
      );
    } catch (err: any) {
      this.dslCompileError = err?.message || 'Syntax error in DSL expression';
    }
  }

  saveDslGenericGate() {
    if (!this.newDslGateName || !this.newDslGateName.trim()) {
      alert('Please provide a name for the gate.');
      return;
    }
    const cleanName = this.newDslGateName.trim().replace(/[^a-zA-Z0-9_]/g, '_');
    if (cleanName === RESERVED_QUBITS_VAR) {
      alert(`'${RESERVED_QUBITS_VAR}' is reserved for the number of qubits and cannot be used as a gate name.`);
      return;
    }
    if (this.dslEditorTab === 'dsl' && this.dslCompileError) {
      alert(this.dslCompileError);
      return;
    }

    let codeToSave = (this.newDslGateCode || '').trim();
    if ((this.dslEditorTab === 'dsl' || !codeToSave) && this.newDslGateExpression && this.newDslGateExpression.trim()) {
      try {
        codeToSave = this.dslService.generateGenericGateCode(
          this.newDslGateExpression,
          cleanName,
          this.getAllDbGates()
        ).trim();
        this.newDslGateCode = codeToSave;
        this.dslCompileError = '';
      } catch (err: any) {
        this.dslCompileError = err?.message || 'Syntax error in DSL expression';
        return;
      }
    }

    if (!codeToSave) {
      alert('Gate code cannot be empty.');
      return;
    }

    const edGate = new EdGate(cleanName, 4);
    edGate.description = this.newDslGateDesc.trim() || `Generic quantum gate ${cleanName} (DSL)`;
    edGate.code = codeToSave;
    edGate.isGeneric = true;
    edGate.isDslGeneric = true;
    edGate.type = 'generic';
    edGate.createdBy = (this.dslEditingCreator || this.gateAuthor || '').trim() || undefined;
    edGate.dslType = cleanName;
    const normalizedExpr = (this.newDslGateExpression || '').trim().replace(/⊗/g, '&');
    this.newDslGateExpression = normalizedExpr;
    edGate.dslExpression = normalizedExpr || undefined;
    (edGate as any).isFunction = true;

    // Registrar los tokens utilizados en el historial de uso frecuente
    this.recordTokensFromExpression(this.newDslGateExpression);

    // Persistir en Base de Datos a través del backend tp3
    this.qiskitService.saveGate(edGate).subscribe({
      next: () => {
        const existingIdx = this.dslGenericGates.findIndex(g => g.name === cleanName);
        if (existingIdx >= 0) {
          this.dslGenericGates[existingIdx] = edGate;
        } else {
          this.dslGenericGates.push(edGate);
          this.dslGenericGates.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        }
        this.customizedGates = this.customizedGates.filter(g => g.name !== cleanName && !this.isGenericDslGate(g));
        this.saveStoredDslExpression(cleanName, this.newDslGateExpression || '');
        this.invalidateDbGatesCache();
        this.refreshDslTemplates();

        this.mensajeTemporal = `Generic gate '${cleanName}' saved successfully to database.`;
        setTimeout(() => this.mensajeTemporal = '', 3500);

        this.mostrarModalDsl = false;
        this.showDslInlineHelp = false;
        this.selectDslGenericGate(edGate);
      },
      error: (err) => {
        console.error('Error saving generic gate to database:', err);
        alert(`Could not save generic gate '${cleanName}' to database: ${err?.error?.message || err?.message || 'Backend error'}`);
      }
    });
  }

  // --- GESTIÓN DE COMPUERTAS GENÉRICAS DSL ---

  openDslGatesManagerModal() {
    this.dslGatesModal = true;
    this.hydrateGenericGateDslExpressions();
  }

  viewDslGateCode(gate: EdGate) {
    this.selectedGate = gate;
    this.modalCodigoGate = true;
  }

  editDslGate(gate: EdGate) {
    this.dslGatesModal = false;
    this.refreshDslTemplates();
    this.selectedDslTemplateId = 'custom';
    this.newDslGateName = gate.name || 'CustomGate';
    this.dslEditingCreator = gate.createdBy || null;
    this.newDslGateDesc = gate.description || '';
    this.newDslGateCode = gate.code || '';
    const decomp = this.dslService.decompilePythonToDsl(gate.code || '', this.getAllDbGates());
    const resolvedExpr = (gate.dslExpression || decomp.expression || '').trim();
    this.newDslGateExpression = resolvedExpr;
    this.dslEditorTab = resolvedExpr ? 'dsl' : 'code';
    this.dslCursorStart = null;
    this.dslCursorEnd = null;
    this.dslCompileError = '';
    if (resolvedExpr) {
      this.onDslExpressionChange();
    }
    this.mostrarModalDsl = true;
    this.showDslInlineHelp = false;
  }

  openDeleteDslGateModal(gate: EdGate) {
    this.dslGateToDelete = gate;
    this.dslDeleteError = '';
    this.showDeleteDslGateModal = true;
  }

  confirmDeleteDslGate() {
    if (!this.dslGateToDelete) return;
    const gateToRemove = this.dslGateToDelete;
    const gateName = gateToRemove.name || '';
    this.dslDeleteError = '';

    this.qiskitService.deleteFromServer(gateToRemove).subscribe({
      next: () => {
        this.dslGenericGates = this.dslGenericGates.filter(g => g.name !== gateName);
        this.customizedGates = this.customizedGates.filter(g => g.name !== gateName);
        this.saveStoredDslExpression(gateName, '');
        this.invalidateDbGatesCache();
        if (this.selectedGate?.name === gateName) {
          this.selectedGate = undefined;
        }
        this.refreshDslTemplates();
        this.dslGateToDelete = undefined;
        this.dslDeleteError = '';
        this.showDeleteDslGateModal = false;
        this.mensajeTemporal = `Generic gate '${gateName}' deleted from database.`;
        setTimeout(() => this.mensajeTemporal = '', 2500);
      },
      error: (err) => {
        console.error('Error deleting generic gate from database:', err);
        this.dslDeleteError = err?.error?.message || err?.message || `Could not delete gate '${gateName}'.`;
      }
    });
  }

  cancelDeleteDslGate() {
    this.dslGateToDelete = undefined;
    this.dslDeleteError = '';
    this.showDeleteDslGateModal = false;
  }

  getGateDslExpression(gate: EdGate): string {
    if ((gate as any).dslExpression) {
      return (gate as any).dslExpression;
    }
    return this.getDslTokenForGate(gate);
  }

  selectDslGenericGate(gate: EdGate) {
    if (this.selectedGate === gate) {
      this.selectedGate = undefined;
      this.selectedGenericGateForPlacement = undefined;
    } else {
      this.selectedGate = gate;
      this.selectedGenericGateForPlacement = gate;
    }
  }

  selectBasicGate(gate: EdGate) {
    this.selectDslGenericGate(gate);
  }

  openBasicGatesModal() {
    this.basicGateSearchQuery = '';
    this.basicGatesModal = true;
    if (!this.basicGates || this.basicGates.length === 0) {
      this.loadGatesFromDatabase();
    }
  }

  closeBasicGatesModal() {
    this.basicGatesModal = false;
  }

  get filteredBasicGates(): EdGate[] {
    if (!this.basicGateSearchQuery || !this.basicGateSearchQuery.trim()) {
      return this.basicGates;
    }
    const q = this.basicGateSearchQuery.trim().toLowerCase();
    return this.basicGates.filter(g =>
      (g.name && g.name.toLowerCase().includes(q)) ||
      (g.description && g.description.toLowerCase().includes(q)) ||
      (g.code && g.code.toLowerCase().includes(q))
    );
  }

  private parseIntegerList(raw: any): number[] {
    if (Array.isArray(raw)) {
      return raw.map(v => parseInt(String(v), 10)).filter(x => !isNaN(x));
    }
    const str = (raw ?? '').toString().trim();
    if (!str) return [];
    return str.replace(/[\[\]]/g, '').split(',').map((s: string) => parseInt(s.trim(), 10)).filter((x: number) => !isNaN(x));
  }

  getParsedTargetsFor(paramName: string, valuesMap: Record<string, any> = this.placementParamValues): number[] {
    const parsed = this.parseIntegerList(valuesMap[paramName]);
    return parsed.length > 0 ? parsed : [2];
  }

  getTargetsDisplayFor(paramName: string): string {
    return `[${this.getParsedTargetsFor(paramName).join(', ')}]`;
  }

  getTargetsCountFor(paramName: string): number {
    return this.getParsedTargetsFor(paramName).length;
  }

  getParsedControlsFor(
    paramName: string,
    valuesMap: Record<string, any> = this.placementParamValues,
    specs: GateParamSpec[] = this.placementParamSpecs,
    nOverride?: number
  ): number[] {
    const n = Math.max(2, Number(nOverride ?? this.getQubitsFromValues(specs, valuesMap, this.dslPlacementQubits)) || 2);
    const controlledSpec = specs.find(s => s.kind === 'controlled');
    const target = controlledSpec
      ? Math.max(0, Math.min(n - 1, Number(valuesMap[controlledSpec.name]) || 0))
      : -1;
    const parsed = this.parseIntegerList(valuesMap[paramName])
      .filter(q => q >= 0 && q < n && q !== target);
    const unique = Array.from(new Set(parsed));
    if (unique.length > 0) return unique;
    return [target === 0 ? 1 : 0];
  }

  getControlsDisplayFor(paramName: string): string {
    return `[${this.getParsedControlsFor(paramName).join(', ')}]`;
  }

  getParsedQubitListFor(
    paramName: string,
    valuesMap: Record<string, any> = this.placementParamValues,
    nOverride?: number
  ): number[] {
    const n = Math.max(1, Number(nOverride ?? this.getQubitsFromValues(this.placementParamSpecs, valuesMap, this.dslPlacementQubits)) || 1);
    const parsed = this.parseIntegerList(valuesMap[paramName]).filter(q => q >= 0 && q < n);
    const unique = Array.from(new Set(parsed));
    if (unique.length > 0) return unique;
    return [0];
  }

  getQubitListDisplayFor(paramName: string): string {
    return `[${this.getParsedQubitListFor(paramName).join(', ')}]`;
  }

  private getQubitsFromValues(specs: GateParamSpec[], valuesMap: Record<string, any>, fallback: number): number {
    const qSpec = specs.find(s => s.kind === 'qubits');
    if (qSpec && valuesMap[qSpec.name] !== undefined && !isNaN(Number(valuesMap[qSpec.name]))) {
      return Math.max(1, Number(valuesMap[qSpec.name]));
    }
    return Math.max(1, Number(fallback) || 1);
  }

  getMultiValueInfo(raw: any): { isMulti: boolean; values: any[]; display: string } {
    if (Array.isArray(raw)) {
      const values = raw
        .map(item => {
          const s = String(item ?? '').trim();
          if (!s) return null;
          return /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : s;
        })
        .filter(v => v !== null);
      return {
        isMulti: values.length > 0,
        values,
        display: `[${values.join(', ')}]`
      };
    }
    const str = String(raw ?? '').trim();
    if (!str) {
      return { isMulti: false, values: [], display: '' };
    }
    const isBracketed = str.startsWith('[') && str.endsWith(']');
    const inner = isBracketed ? str.slice(1, -1).trim() : str;
    const hasComma = inner.includes(',');
    if (!isBracketed && !hasComma) {
      const val = /^-?\d+(?:\.\d+)?$/.test(str) ? Number(str) : str;
      return { isMulti: false, values: [val], display: str };
    }
    const values = inner
      .split(',')
      .map(tok => tok.trim())
      .filter(tok => tok.length > 0)
      .map(tok => (/^-?\d+(?:\.\d+)?$/.test(tok) ? Number(tok) : tok));
    return {
      isMulti: isBracketed || values.length > 1,
      values,
      display: `[${values.join(', ')}]`
    };
  }

  get hasPlacementTargetsAndIterations(): boolean {
    if (!this.placementParamSpecs.some(p => p.kind === 'iterations')) return false;
    return this.placementParamSpecs.some(p => p.kind === 'targets' || p.kind === 'number');
  }

  get optimalGroverIterations(): number {
    const n = Math.max(1, Math.min(20, this.getQubitsFromValues(this.placementParamSpecs, this.placementParamValues, this.dslPlacementQubits)));
    const m = Math.max(1, this.placementTargetsCount);
    const totalStates = Math.pow(2, n);
    if (totalStates <= m) return 1;
    return Math.max(1, Math.round((Math.PI / 4) * Math.sqrt(totalStates / m)));
  }

  get placementTargetsCount(): number {
    const targetSpec = this.placementParamSpecs.find(p => p.kind === 'targets');
    if (targetSpec) return this.getTargetsCountFor(targetSpec.name);
    const numSpec = this.placementParamSpecs.find(p => p.kind === 'number');
    if (numSpec) {
      const info = this.getMultiValueInfo(this.placementParamValues[numSpec.name]);
      return Math.max(1, info.values.length);
    }
    return 1;
  }

  private computeMinQubitsForGate(gate: EdGate | null | undefined, specs: GateParamSpec[]): number {
    if (!gate) return 1;
    let minQ = (!gate.isTemporal && gate.qubits && gate.qubits > 1) ? gate.qubits : 1;
    if (specs.some(p => p.kind === 'controls' || p.kind === 'controlled')) {
      minQ = Math.max(minQ, 2);
    }

    const code = gate.code || '';
    if (code) {
      const allGates = this.getAllDbGates();
      if (gate.isTemporal && gate.dslType) {
        const base = allGates.find(g => g?.name?.toLowerCase() === gate.dslType!.toLowerCase());
        if (base?.qubits && base.qubits > minQ) {
          minQ = base.qubits;
        }
      }
      const callRegex = /\.append\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
      let m: RegExpExecArray | null;
      while ((m = callRegex.exec(code)) !== null) {
        const fn = m[1].toLowerCase();
        const sub = allGates.find(g => {
          if (!g?.code) return false;
          const dm = g.code.match(/^\s*def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/m);
          return dm && dm[1].toLowerCase() === fn;
        });
        if (sub && sub.qubits && sub.qubits > minQ) {
          minQ = sub.qubits;
        }
      }
    }
    return minQ;
  }

  private clampParamValues(specs: GateParamSpec[], valuesMap: Record<string, any>, minQ: number, fallbackN: number): number {
    const qSpec = specs.find(p => p.kind === 'qubits');
    let n: number;
    if (qSpec) {
      const cur = Number(valuesMap[qSpec.name]);
      n = isNaN(cur) ? minQ : Math.max(minQ, cur);
      valuesMap[qSpec.name] = n;
    } else {
      n = Math.max(minQ, Number(fallbackN) || minQ);
    }

    for (const spec of specs) {
      if (spec.kind === 'controlled' || spec.kind === 'qubit_index') {
        const cur = Number(valuesMap[spec.name]);
        if (isNaN(cur) || cur < 0 || cur >= n) {
          valuesMap[spec.name] = Math.max(0, n - 1);
        }
      } else if (spec.kind === 'subqubits') {
        const cur = Number(valuesMap[spec.name]);
        if (isNaN(cur) || cur < 1) {
          valuesMap[spec.name] = 1;
        } else if (cur > n) {
          valuesMap[spec.name] = n;
        }
      }
    }
    return n;
  }

  get minPlacementQubits(): number {
    return this.computeMinQubitsForGate(this.selectedGenericGateForPlacement, this.placementParamSpecs);
  }

  get minEditingTemporalQubits(): number {
    return this.computeMinQubitsForGate(this.editingTemporalGate, this.editingTemporalParamSpecs);
  }

  get maxPlacementQubits(): number {
    return Math.max(
      16,
      this.qubitsConfiguration?.qubits || 0,
      this.circuit?.qubits?.length || 0
    );
  }

  onPlacementParamsChange(): void {
    this.dslPlacementError = '';
    this.dslPlacementQubits = this.clampParamValues(
      this.placementParamSpecs,
      this.placementParamValues,
      this.minPlacementQubits,
      this.dslPlacementQubits
    );
    if (this.hasPlacementTargetsAndIterations) {
      const iterSpec = this.placementParamSpecs.find(p => p.kind === 'iterations');
      if (iterSpec) {
        this.placementParamValues[iterSpec.name] = this.optimalGroverIterations;
      }
    }
  }

  applyOptimalIterationsFor(paramName: string): void {
    this.placementParamValues[paramName] = this.optimalGroverIterations;
  }

  private initParamValues(specs: GateParamSpec[], existingParams: any, fallbackQubits: number, minQubits: number): Record<string, any> {
    const values: Record<string, any> = {};
    const existingValues = existingParams?.values && typeof existingParams.values === 'object' ? existingParams.values : {};
    const existingCustom = existingParams?.customParams && typeof existingParams.customParams === 'object' ? existingParams.customParams : {};

    // First pass: resolve qubit count `n` (or user's qubit var)
    const qSpec = specs.find(s => s.kind === 'qubits');
    let resolvedQubits = fallbackQubits;
    if (qSpec) {
      const fromExisting = existingValues[qSpec.name] ?? existingParams?.[qSpec.name];
      if (fromExisting !== undefined && !isNaN(Number(fromExisting))) {
        resolvedQubits = Number(fromExisting);
      } else if (qSpec.defaultValue && !isNaN(parseInt(qSpec.defaultValue, 10))) {
        resolvedQubits = parseInt(qSpec.defaultValue, 10);
      }
      resolvedQubits = Math.max(minQubits, resolvedQubits);
      values[qSpec.name] = resolvedQubits;
    } else {
      resolvedQubits = Math.max(minQubits, fallbackQubits);
    }

    // Second pass: resolve controlled qubit(s) so controls default can exclude them
    let firstControlled = Math.max(0, resolvedQubits - 1);
    for (const spec of specs) {
      if (spec.kind !== 'controlled') continue;
      const existing = existingValues[spec.name] ?? existingCustom[spec.name] ?? existingParams?.[spec.name]
        ?? existingParams?.controlled ?? existingParams?.target;
      if (existing !== undefined && existing !== null && !isNaN(Number(existing))) {
        values[spec.name] = Math.min(resolvedQubits - 1, Math.max(0, Number(existing)));
      } else if (spec.defaultValue && spec.defaultValue !== 'None' && !isNaN(Number(spec.defaultValue))) {
        values[spec.name] = Math.min(resolvedQubits - 1, Math.max(0, Number(spec.defaultValue)));
      } else {
        values[spec.name] = Math.max(0, resolvedQubits - 1);
      }
      firstControlled = values[spec.name];
    }

    // Third pass: resolve every remaining parameter purely by its `kind` and `defaultValue`
    for (const spec of specs) {
      if (spec.kind === 'qubits' || spec.kind === 'controlled') continue;

      let existing = existingValues[spec.name] ?? existingCustom[spec.name] ?? existingParams?.[spec.name];
      if (existing === undefined) {
        if (spec.kind === 'targets') existing = existingParams?.targets;
        else if (spec.kind === 'iterations') existing = existingParams?.iterations ?? existingParams?.k;
        else if (spec.kind === 'controls') existing = existingParams?.controls ?? existingParams?.control;
        else if (spec.kind === 'angle') existing = existingParams?.phase ?? existingParams?.alpha;
        else if (spec.kind === 'order') existing = existingParams?.order;
      }

      if (spec.kind === 'targets') {
        if (existing !== undefined && existing !== null) {
          values[spec.name] = Array.isArray(existing) ? `[${existing.join(', ')}]` : String(existing);
        } else if (spec.defaultValue) {
          const v = spec.defaultValue.trim();
          values[spec.name] = v.startsWith('[') ? v : `[${v}]`;
        } else {
          values[spec.name] = '[2]';
        }
      } else if (spec.kind === 'controls') {
        if (Array.isArray(existing) && existing.length > 0) {
          values[spec.name] = `[${existing.join(', ')}]`;
        } else if (existing !== undefined && existing !== null && String(existing).trim()) {
          const s = String(existing).trim();
          values[spec.name] = s.startsWith('[') ? s : `[${s}]`;
        } else if (spec.defaultValue && spec.defaultValue !== 'None') {
          const s = spec.defaultValue.trim();
          values[spec.name] = s.startsWith('[') ? s : `[${s}]`;
        } else {
          const ctrls: number[] = [];
          for (let i = 0; i < resolvedQubits; i++) {
            if (i !== firstControlled) ctrls.push(i);
          }
          values[spec.name] = `[${(ctrls.length > 0 ? ctrls : [0]).join(', ')}]`;
        }
      } else if (spec.kind === 'subqubits') {
        if (existing !== undefined && existing !== null && !isNaN(Number(existing))) {
          values[spec.name] = Math.min(resolvedQubits, Math.max(1, Number(existing)));
        } else if (spec.defaultValue && !isNaN(Number(spec.defaultValue))) {
          values[spec.name] = Math.min(resolvedQubits, Math.max(1, Number(spec.defaultValue)));
        } else {
          values[spec.name] = Math.max(1, Math.min(resolvedQubits, Math.floor(resolvedQubits / 2) || 1));
        }
      } else if (spec.kind === 'qubit_index') {
        if (existing !== undefined && existing !== null && !isNaN(Number(existing))) {
          values[spec.name] = Math.min(resolvedQubits - 1, Math.max(0, Number(existing)));
        } else if (spec.defaultValue && !isNaN(Number(spec.defaultValue))) {
          values[spec.name] = Math.min(resolvedQubits - 1, Math.max(0, Number(spec.defaultValue)));
        } else {
          values[spec.name] = 0;
        }
      } else if (spec.kind === 'qubit_list') {
        if (Array.isArray(existing) && existing.length > 0) {
          values[spec.name] = `[${existing.join(', ')}]`;
        } else if (existing !== undefined && existing !== null && String(existing).trim()) {
          const s = String(existing).trim();
          values[spec.name] = s.startsWith('[') ? s : `[${s}]`;
        } else if (spec.defaultValue && spec.defaultValue !== 'None') {
          const s = spec.defaultValue.trim();
          values[spec.name] = s.startsWith('[') ? s : `[${s}]`;
        } else {
          values[spec.name] = resolvedQubits >= 2 ? '[0, 1]' : '[0]';
        }
      } else if (spec.kind === 'iterations') {
        if (existing !== undefined && existing !== null && !isNaN(Number(existing))) {
          values[spec.name] = Number(existing);
        } else if (spec.defaultValue && !isNaN(Number(spec.defaultValue))) {
          values[spec.name] = Number(spec.defaultValue);
        } else {
          values[spec.name] = 2;
        }
      } else if (spec.kind === 'order') {
        const defOrd = (spec.defaultValue || '+').replace(/['"]/g, '').trim();
        const valOrd = (existing ?? defOrd).toString().replace(/['"]/g, '').trim();
        values[spec.name] = valOrd === '-' ? '-' : '+';
      } else if (spec.kind === 'angle') {
        if (Array.isArray(existing) && existing.length > 0) {
          values[spec.name] = `[${existing.join(', ')}]`;
        } else {
          values[spec.name] = (existing !== undefined && existing !== null && String(existing).trim() !== '')
            ? String(existing).trim()
            : (spec.defaultValue || 'pi');
        }
      } else {
        if (existing !== undefined && existing !== null && String(existing).trim() !== '') {
          values[spec.name] = Array.isArray(existing) ? `[${existing.join(', ')}]` : String(existing);
        } else {
          values[spec.name] = (spec.defaultValue || '').replace(/^['"]|['"]$/g, '');
        }
      }
    }

    return values;
  }

  private buildDslParamsFromValues(
    specs: GateParamSpec[],
    rawValues: Record<string, any>,
    n: number,
    gateType: string
  ): any {
    const resolvedByName: Record<string, any> = {};
    const dslParams: any = {
      type: gateType,
      values: resolvedByName,
      specifiedFields: ['name', ...specs.map(s => `param:${s.name}`)]
    };

    for (const spec of specs) {
      const raw = rawValues[spec.name];
      if (spec.kind === 'qubits') {
        resolvedByName[spec.name] = n;
        dslParams[spec.name] = n;
      } else if (spec.kind === 'targets') {
        const arr = this.getParsedTargetsFor(spec.name, rawValues);
        resolvedByName[spec.name] = arr;
        dslParams[spec.name] = arr;
        if (dslParams.targets === undefined) dslParams.targets = arr;
      } else if (spec.kind === 'controls') {
        const arr = this.getParsedControlsFor(spec.name, rawValues, specs, n);
        resolvedByName[spec.name] = arr;
        dslParams[spec.name] = arr;
        if (dslParams.controls === undefined) dslParams.controls = arr;
      } else if (spec.kind === 'controlled') {
        let t = Number(raw);
        if (isNaN(t) || t < 0 || t >= n) t = Math.max(0, n - 1);
        resolvedByName[spec.name] = t;
        dslParams[spec.name] = t;
        if (dslParams.controlled === undefined) dslParams.controlled = t;
      } else if (spec.kind === 'subqubits') {
        let m = Number(raw);
        if (isNaN(m) || m < 1) m = 1;
        if (m > n) m = n;
        resolvedByName[spec.name] = m;
        dslParams[spec.name] = m;
      } else if (spec.kind === 'qubit_index') {
        let q = Number(raw);
        if (isNaN(q) || q < 0 || q >= n) q = 0;
        resolvedByName[spec.name] = q;
        dslParams[spec.name] = q;
      } else if (spec.kind === 'qubit_list') {
        const arr = this.getParsedQubitListFor(spec.name, rawValues, n);
        resolvedByName[spec.name] = arr;
        dslParams[spec.name] = arr;
      } else if (spec.kind === 'iterations') {
        const k = Math.max(1, Number(raw) || 2);
        resolvedByName[spec.name] = k;
        dslParams[spec.name] = k;
        if (dslParams.iterations === undefined) dslParams.iterations = k;
      } else if (spec.kind === 'order') {
        const ord = String(raw || '+').trim() === '-' ? '-' : '+';
        resolvedByName[spec.name] = ord;
        dslParams[spec.name] = ord;
        if (dslParams.order === undefined) dslParams.order = ord;
      } else if (spec.kind === 'angle') {
        const multi = this.getMultiValueInfo(raw);
        const angVal = (multi.isMulti && multi.values.length > 0)
          ? multi.values
          : ((raw ?? spec.defaultValue ?? 'pi').toString().trim() || 'pi');
        resolvedByName[spec.name] = angVal;
        dslParams[spec.name] = angVal;
        if (dslParams.phase === undefined) dslParams.phase = angVal;
      } else if (spec.kind === 'list') {
        const multi = this.getMultiValueInfo(raw);
        const listVal = multi.values.length > 0 ? multi.values : (raw ?? spec.defaultValue ?? '[]').toString().trim();
        resolvedByName[spec.name] = listVal;
        dslParams[spec.name] = listVal;
      } else {
        const multi = this.getMultiValueInfo(raw);
        const resolvedVal = (multi.isMulti && multi.values.length > 0)
          ? multi.values
          : (raw ?? spec.defaultValue ?? '').toString().trim();
        resolvedByName[spec.name] = resolvedVal;
        dslParams[spec.name] = resolvedVal;
      }
    }

    return dslParams;
  }

  openDslGatePlacementModal(gate: EdGate) {
    this.selectedGenericGateForPlacement = gate;
    this.selectedDslGenericType = (gate as any).dslType || gate.name || '';
    this.placementParamSpecs = this.dslService.extractGateParameters(gate, this.getAllDbGates());

    const fallbackQubits = gate.qubits && gate.qubits > 0 && gate.qubits <= this.maxPlacementQubits ? gate.qubits : 4;
    this.placementParamValues = this.initParamValues(
      this.placementParamSpecs,
      (gate as any)?.dslParams || {},
      fallbackQubits,
      this.minPlacementQubits
    );
    this.dslPlacementQubits = this.getQubitsFromValues(this.placementParamSpecs, this.placementParamValues, fallbackQubits);

    if (this.hasPlacementTargetsAndIterations && !(gate as any)?.dslParams?.iterations) {
      const iterSpec = this.placementParamSpecs.find(p => p.kind === 'iterations');
      if (iterSpec) {
        this.placementParamValues[iterSpec.name] = this.optimalGroverIterations;
      }
    }

    this.dslPlacementName = this.selectedDslGenericType;
    this.saveAsTemporalGate = false;
    this.temporalGateName = this.dslPlacementName;
    this.dslPlacementError = '';
    this.showDslPlacementModal = true;
  }

  confirmDslGatePlacement() {
    if (this.currentStartQubit === null || this.currentColumn === null || !this.circuit) return;

    const mainQubit = this.currentStartQubit;
    const col = this.currentColumn;
    const minQ = this.minPlacementQubits;
    const n = Math.max(minQ, this.getQubitsFromValues(this.placementParamSpecs, this.placementParamValues, this.dslPlacementQubits));
    this.dslPlacementQubits = n;

    let gateName = this.dslPlacementName || this.selectedDslGenericType;
    if (this.saveAsTemporalGate && this.temporalGateName && this.temporalGateName.trim()) {
      gateName = this.temporalGateName.trim();
    }

    const dslParams = this.buildDslParamsFromValues(
      this.placementParamSpecs,
      this.placementParamValues,
      n,
      this.selectedDslGenericType
    );

    // Adaptar el código de la puerta a partir de su definición cargada de BD (o temporal)
    const overrideCode = this.selectedGenericGateForPlacement?.isTemporal
      ? this.selectedGenericGateForPlacement?.code
      : undefined;
    const gateCode = this.dslService.adaptGateCode(
      this.selectedDslGenericType,
      n,
      gateName,
      dslParams,
      this.getAllDbGates(),
      overrideCode
    );

    // Configurar la puerta genérica seleccionada con n cúbits y sus parámetros
    const configuredGate = new EdGate(gateName, n);
    configuredGate.code = gateCode;
    configuredGate.description = `${this.selectedDslGenericType} (${n} qubits)`;
    configuredGate.isDslGeneric = true;
    configuredGate.isGeneric = true;
    configuredGate.isBasicGate = Boolean(this.selectedGenericGateForPlacement?.isBasicGate);
    configuredGate.dslType = this.selectedDslGenericType;
    configuredGate.dslParams = dslParams;
    configuredGate.specifiedFields = dslParams.specifiedFields;

    if (this.saveAsTemporalGate) {
      configuredGate.isTemporal = true;
      this.saveTemporalGate(configuredGate);
      this.saveAsTemporalGate = false;
      this.temporalGateName = '';
    }

    // If editing an already-placed gate on the grid, update it in place without requiring re-placement
    if (this.editingPlacedGateContext) {
      const ctx = this.editingPlacedGateContext;
      const targetQubits = n === ctx.oldQubits.length
        ? ctx.oldQubits
        : Array.from({ length: n }, (_, idx) => ctx.oldQubits[0] + idx);

      const conflictingQubits = this.findConflictingQubits(targetQubits, ctx.column, ctx.transactionId);

      if (conflictingQubits.length > 0) {
        const conflicts = conflictingQubits.map(q => `q${q}`).join(', ');
        this.dslPlacementError =
          `Cannot resize ${gateName} to ${n} qubits in Col ${ctx.column}: ${conflicts} already occupied by another gate.`;
        return;
      }
      this.dslPlacementError = '';

      this.clearPlacedGateInstance(ctx.oldQubits, ctx.column, ctx.transactionId);
      this.placeConfiguredGateOnExactQubits(configuredGate, targetQubits, ctx.column);

      this.editingPlacedGateContext = null;
      this.showDslPlacementModal = false;
      this.currentStartQubit = null;
      this.currentColumn = null;
      this.mensajeTemporal = `Gate '${gateName}' updated on grid.`;
      setTimeout(() => this.mensajeTemporal = '', 2500);
      return;
    }

    this.selectedGate = configuredGate;
    this.showDslPlacementModal = false;

    const minRequired = Math.max(this.circuit.qubits.length, n, mainQubit + n);
    if (minRequired > this.circuit.qubits.length) {
      if (this.qubitsConfiguration) {
        this.qubitsConfiguration.qubits = minRequired;
        this.qubitsConfiguration.matrix = Array.from({ length: minRequired }, (_, i) => i);
      }
      this.circuit.resizeTo(minRequired);
    }

    if (n === 1) {
      this.placeGate(mainQubit, col);
      this.currentStartQubit = null;
      this.currentColumn = null;
      return;
    }

    this.pendingColumn = col;
    this.showPlacementChoiceModal = true;
  }

  cancelDslPlacement() {
    this.showDslPlacementModal = false;
    this.editingPlacedGateContext = null;
    this.dslPlacementError = '';
  }

  // --- MÉTODOS PARA PUERTAS TEMPORALES (TEMPORAL GATES) ---

  onSaveAsTemporalGateToggle() {
    if (this.saveAsTemporalGate && (!this.temporalGateName || !this.temporalGateName.trim())) {
      this.temporalGateName = this.dslPlacementName || this.selectedDslGenericType || 'TemporalGate';
    }
  }

  onTemporalGateNameChange() {
    if (this.temporalGateName && this.temporalGateName.trim()) {
      this.dslPlacementName = this.temporalGateName.trim();
    }
  }

  saveTemporalGate(gate: EdGate) {
    const temporalCopy = gate.copy();
    temporalCopy.isTemporal = true;
    temporalCopy.isGeneric = true;
    temporalCopy.isDslGeneric = true;
    temporalCopy.specifiedFields = (gate as any).specifiedFields ? [...(gate as any).specifiedFields] : undefined;
    const existingIdx = this.temporalGates.findIndex(g => g.name === gate.name);
    if (existingIdx >= 0) {
      this.temporalGates[existingIdx] = temporalCopy;
    } else {
      this.temporalGates.push(temporalCopy);
    }
    this.persistTemporalGates();
    this.mensajeTemporal = `Saved temporal gate '${gate.name}'`;
    setTimeout(() => this.mensajeTemporal = '', 2500);
  }

  persistTemporalGates() {
    try {
      const serialized = this.temporalGates.map(g => ({
        name: g.name,
        qubits: g.qubits,
        code: g.code,
        description: g.description,
        isTemporal: true,
        isGeneric: true,
        isDslGeneric: true,
        dslType: (g as any).dslType || g.name,
        dslParams: (g as any).dslParams || {},
        specifiedFields: (g as any).specifiedFields || (g as any).dslParams?.specifiedFields || ['name']
      }));
      localStorage.setItem(this.LOCAL_STORAGE_KEYS.TEMPORAL_GATES, JSON.stringify(serialized));
    } catch (err) {
      console.error('Error saving temporal gates to localStorage', err);
    }
  }

  loadTemporalGates() {
    try {
      const raw = localStorage.getItem(this.LOCAL_STORAGE_KEYS.TEMPORAL_GATES);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.temporalGates = parsed.map((item: any) => {
            const g = new EdGate(item.name, item.qubits || 1);
            g.code = item.code || '';
            g.description = item.description || `Temporal gate: ${item.name} (${item.qubits || 1} qubits)`;
            (g as any).isTemporal = true;
            (g as any).isGeneric = true;
            (g as any).isDslGeneric = true;
            (g as any).dslType = item.dslType || item.name;
            (g as any).dslParams = item.dslParams || {};
            (g as any).specifiedFields = item.specifiedFields || (item.dslParams && item.dslParams.specifiedFields) || undefined;
            return g;
          });
        }
      }
    } catch (err) {
      console.error('Error loading temporal gates from localStorage', err);
    }
  }

  selectTemporalGate(gate: EdGate) {
    if (this.selectedGate === gate) {
      this.selectedGate = undefined;
    } else {
      this.selectedGate = gate;
    }
  }

  openTemporalGatesManagerModal() {
    this.temporalGatesModal = true;
  }

  viewTemporalGateCode(gate: EdGate) {
    if (!gate.code || !gate.code.trim()) {
      const dslType = gate.dslType || gate.name || '';
      const n = gate.qubits || 1;
      const params = gate.dslParams || {};
      gate.code = this.dslService.adaptGateCode(dslType, n, gate.name || dslType, params, this.getAllDbGates());
    }
    this.selectedGate = gate;
    this.modalCodigoGate = true;
    this.copiarCodigoGate();
  }

  openEditTemporalGateModal(gate: EdGate) {
    this.editingTemporalGate = gate;
    this.editingTemporalParamSpecs = this.dslService.extractGateParameters(gate, this.getAllDbGates());
    this.editingTemporalGateName = gate.name || '';
    const minQ = this.minEditingTemporalQubits;
    this.editingTemporalParamValues = this.initParamValues(
      this.editingTemporalParamSpecs,
      (gate as any).dslParams || {},
      gate.qubits || minQ,
      minQ
    );
    this.editingTemporalGateQubits = this.getQubitsFromValues(
      this.editingTemporalParamSpecs,
      this.editingTemporalParamValues,
      gate.qubits || minQ
    );
    this.onEditingTemporalGateParamChange();
    this.showEditTemporalGateModal = true;
  }

  onEditingTemporalGateParamChange() {
    if (!this.editingTemporalGate) return;
    this.editingTemporalGateQubits = this.clampParamValues(
      this.editingTemporalParamSpecs,
      this.editingTemporalParamValues,
      this.minEditingTemporalQubits,
      this.editingTemporalGate.qubits || 1
    );
  }

  saveEditedTemporalGate() {
    if (!this.editingTemporalGate) return;
    const newName = (this.editingTemporalGateName || this.editingTemporalGate.name || '').trim();
    if (!newName) {
      alert('Please enter a gate name.');
      return;
    }
    const n = this.getQubitsFromValues(
      this.editingTemporalParamSpecs,
      this.editingTemporalParamValues,
      this.editingTemporalGate.qubits || 1
    );
    const oldName = this.editingTemporalGate.name;
    const dslType = this.editingTemporalGate.dslType || this.editingTemporalGate.name || '';

    const updatedParams = this.buildDslParamsFromValues(
      this.editingTemporalParamSpecs,
      this.editingTemporalParamValues,
      n,
      dslType
    );

    const newCode = this.dslService.adaptGateCode(
      dslType,
      n,
      newName,
      updatedParams,
      this.getAllDbGates(),
      this.editingTemporalGate.code
    );

    this.editingTemporalGate.name = newName;
    this.editingTemporalGate.qubits = n;
    this.editingTemporalGate.code = newCode;
    this.editingTemporalGate.description = `Temporal gate: ${dslType} (${n} qubits)`;
    (this.editingTemporalGate as any).dslParams = updatedParams;
    (this.editingTemporalGate as any).dslType = dslType;
    (this.editingTemporalGate as any).isTemporal = true;
    (this.editingTemporalGate as any).isGeneric = true;
    (this.editingTemporalGate as any).isDslGeneric = true;
    (this.editingTemporalGate as any).specifiedFields = updatedParams.specifiedFields;

    if (this.circuit) {
      for (const q of this.circuit.qubits) {
        for (const g of q.gates) {
          if (g && (g.name === oldName || g.name === newName)) {
            g.name = newName;
            g.code = newCode;
            (g as any).dslParams = updatedParams;
            (g as any).specifiedFields = updatedParams.specifiedFields;
          }
        }
      }
      for (const reg of this.gateRegistry) {
        if (reg.name === oldName || reg.name === newName) {
          reg.name = newName;
          reg.dslParams = updatedParams;
        }
      }
    }

    this.persistTemporalGates();
    this.showEditTemporalGateModal = false;
    this.editingTemporalGate = null;
    this.mensajeTemporal = `Temporal gate '${newName}' updated successfully`;
    setTimeout(() => this.mensajeTemporal = '', 2500);
  }

  cancelEditTemporalGate() {
    this.editingTemporalGate = null;
    this.showEditTemporalGateModal = false;
  }

  openDeleteTemporalGateModal(gate: EdGate) {
    this.temporalGateToDelete = gate;
    this.showDeleteTemporalGateModal = true;
  }

  confirmDeleteTemporalGate() {
    if (!this.temporalGateToDelete) return;
    const name = this.temporalGateToDelete.name || '';
    this.temporalGates = this.temporalGates.filter(g => g.name !== name);
    this.persistTemporalGates();
    if (this.selectedGate?.name === name) {
      this.selectedGate = undefined;
    }
    this.temporalGateToDelete = null;
    this.showDeleteTemporalGateModal = false;
    this.mensajeTemporal = `Temporal gate '${name}' deleted`;
    setTimeout(() => this.mensajeTemporal = '', 2500);
  }

  cancelDeleteTemporalGate() {
    this.temporalGateToDelete = null;
    this.showDeleteTemporalGateModal = false;
  }

  deleteAllTemporalGates() {
    if (this.temporalGates.length === 0) return;
    this.showDeleteAllTemporalModal = true;
  }

  confirmDeleteAllTemporalGates() {
    this.temporalGates = [];
    this.persistTemporalGates();
    if ((this.selectedGate as any)?.isTemporal) {
      this.selectedGate = undefined;
    }
    this.showDeleteAllTemporalModal = false;
    this.mensajeTemporal = 'All temporal gates deleted';
    setTimeout(() => this.mensajeTemporal = '', 2500);
  }

  cancelDeleteAllTemporalGates() {
    this.showDeleteAllTemporalModal = false;
  }

  getTemporalGateSpecs(gate: EdGate): string {
    const p = (gate as any).dslParams || {};
    const type = (gate as any).dslType || gate.name;
    const parts: string[] = [`Type: ${type}`];

    if (p.values && typeof p.values === 'object' && Object.keys(p.values).length > 0) {
      for (const [k, v] of Object.entries(p.values)) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          parts.push(`${k}: ${Array.isArray(v) ? `[${v.join(', ')}]` : v}`);
        }
      }
      return parts.join(' | ');
    }

    parts.push(`n: ${gate.qubits}`);
    return parts.join(' | ');
  }
}
