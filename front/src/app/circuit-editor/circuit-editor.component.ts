import { Component } from '@angular/core';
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
import { QuantumDslService, DslPreset, DslGateTemplate } from './dsl/quantum-dsl.service';
import { InstantiatedCircuit } from './dsl/quantum-dsl.model';

interface QProgramExpression { name: string; expr: string; description: string; type: string; }
interface QProgram { id: string; qubits: number; expressions: QProgramExpression[]; shots: number; generator: any; qcodes: { platform: string, code: string }[]; qCircuit: any; }
interface ProjectListItem { id: string; name: string; type: string; }
interface StoredProject { id: string; name: string; qProgram: any; projectNotes: any[]; }
interface FinalPayload { circuit: any; user: { id: string }; }
interface CircuitGate { id: string; name: string; column: number; qubits: number[]; parentQubit: number; transactionId: string; dslParams?: any; }

@Component({
  selector: 'app-circuit-editor',
  templateUrl: './circuit-editor.component.html',
  styleUrls: ['./circuit-editor.component.css'],
})
export class CircuitEditorComponent {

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
  defaultGates: EdGate[] = [
    new EdGate('M', 1),
    new EdGate('H', 1)
  ];

  basicGates: EdGate[] = [];
  basicGatesModal: boolean = false;
  basicGateSearchQuery: string = '';

  dslGenericGates: EdGate[] = [];

  // Temporal gates (stored exclusively in localStorage, not in database)
  temporalGates: EdGate[] = [];
  saveAsTemporalGate: boolean = false;
  temporalGateName: string = '';
  temporalGatesModal: boolean = false;
  showEditTemporalGateModal: boolean = false;
  editingTemporalGate: EdGate | null = null;
  editingTemporalGateName: string = '';
  editingTemporalGateQubits: number = 1;
  editingTemporalGateTargets: string = '';
  editingTemporalGateIterations: number = 2;
  editingTemporalGatePhase: string = 'pi';
  editingTemporalGateTargetQubit: number = 0;
  editingTemporalGateOrder: string = '+';
  editingTemporalGateSubValues: string = '2, 7';
  editingTemporalGatePreviewCode: string = '';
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
  gateMselected: boolean = false;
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
  selectedDslTemplateId: string = 'diffuser';
  newDslGateName: string = 'Diffuser';
  newDslGateDesc: string = 'Grover Diffuser: D(n) = h(n) · x(n) · mcp(n, pi, n-1) · x(n) · h(n)';
  newDslGateExpression: string = 'Diffuser = h(n) · x(n) · mcp(n, pi, n-1) · x(n) · h(n)';
  newDslGateCode: string = '';
  dslCompileError: string = '';
  selectedGenericGateForPlacement?: EdGate;
  showDslFloatingHelp: boolean = false;
  dslHelpActiveTab: 'overview' | 'template' | 'dsl' | 'code' | 'metadata' = 'overview';
  dslEditorTab: 'dsl' | 'code' = 'dsl';
  dslPaletteCategory: 'common' | 'control' | 'basic' | 'blocks' = 'common';
  dslBasicSubCategory: 'all' | 'half' | 'quarter' | 'eighth' | 'controlled' | 'rotations' = 'all';
  showDslCodePreview: boolean = false;
  dslCommonFilterMode: 'most_used' | 'recent' = 'most_used';
  dslTokenUsageList: Array<{
    token: string;
    label: string;
    category: 'control' | 'basic' | 'block';
    count: number;
    lastUsed: number;
  }> = [];

  selectedDslPresetId: string = 'g_4_2_7_expanded';
  dslExpression: string = "g_4_2_7 = h(4) · [O(4, 2) · O(4, 7) · D(4)]{3} · M(4, '+')";
  dslExpansionMode: 'EXPANDED' | 'MODULAR_BLOCKS' = 'EXPANDED';
  dslQubits: number = 4;
  dslError: string = '';
  dslCompiledCircuit?: InstantiatedCircuit;
  dslActiveTab: 'summary' | 'qiskit_modular' | 'qiskit_inline' | 'ast' = 'summary';

  // Parámetros para colocar puertas DSL en la cuadrícula
  showDslPlacementModal: boolean = false;
  selectedDslGenericType: string = '';
  dslPlacementName: string = '';
  dslPlacementQubits: number = 4;
  dslPlacementValue: number = 2;
  dslPlacementTargetsInput: string = '[2]';
  dslPlacementAlpha: string = 'pi';
  dslPlacementTarget: number = 3;
  dslPlacementOrder: string = '+';
  dslPlacementIterations: number = 2;
  dslPlacementSubValues: string = '2, 7';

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

    const hGate = this.defaultGates.find(g => g.name === 'H');
    if (hGate) {
      hGate.description = 'Hadamard gate';
      hGate.code = 'circuit.h(i)';
    }
  }

  loadGatesFromDatabase() {
    this.qiskitService.getCustomizedGates().subscribe(
      gates => {
        const basicPreferredOrder = [
          'H', 'X', 'Y', 'Z', 'Swap',
          'S', 'S^-1', 'Y^½', 'Y^-½', 'X^½', 'X^-½',
          'T', 'T^-1', 'Y^¼', 'Y^-¼', 'X^¼', 'X^-¼',
          'CZ', 'CX', 'CY', 'CH', 'CCX', 'CSwap',
          'Rx', 'Ry', 'Rz'
        ];
        const basicLowerMap = new Set(basicPreferredOrder.map(n => n.toLowerCase()));
        const legacyNames = new Set(['√x', '√x†', '√y', '√y†', 's†', 't†', 's⁻¹', 't⁻¹']);

        for (let i = 0; i < gates.length; i++) {
          const g = gates[i];
          const rawName = g.name || '';
          const lowerName = rawName.toLowerCase();

          // Purgar y omitir compuertas con nombres obsoletos que pudieran provenir de BDs sin migrar
          if (legacyNames.has(lowerName)) {
            this.qiskitService.deleteFromServer({ name: rawName } as any).subscribe({ error: () => {} });
            continue;
          }

          const gateType = (g.type || '').toLowerCase();
          const isBasic = gateType === 'genericbasic' || gateType === 'basic' || basicLowerMap.has(lowerName);

          // Omitir compuertas canvas por defecto (como M) excepto si es una compuerta básica registrada
          if (!isBasic && this.defaultGates.some(dg => dg.name === rawName)) continue;

          let edGate = new EdGate(rawName, g.qubits);
          edGate.description = g.description;
          edGate.code = g.code;
          edGate.isGeneric = Boolean(g.isGeneric ?? g.generic ?? g.isDslGeneric ?? false);
          (edGate as any).isFunction = g.function ?? g.isFunction;
          edGate.type = g.type || (isBasic ? 'genericBasic' : 'custom');

          if (isBasic) {
            edGate.isGeneric = true;
            (edGate as any).isDslGeneric = true;
            (edGate as any).dslType = rawName;
            (edGate as any).isBasicGate = true;
            edGate.type = 'genericBasic';
            const existingIdx = this.basicGates.findIndex(bg => bg.name === rawName);
            if (existingIdx >= 0) {
              this.basicGates[existingIdx] = edGate;
            } else {
              this.basicGates.push(edGate);
            }
          } else if (this.isGenericDslGate(edGate) || gateType === 'generic') {
            edGate.isGeneric = true;
            (edGate as any).isDslGeneric = true;
            (edGate as any).dslType = rawName;
            edGate.type = 'generic';
            const existingIdx = this.dslGenericGates.findIndex(dg => dg.name === rawName);
            if (existingIdx >= 0) {
              this.dslGenericGates[existingIdx] = edGate;
            } else {
              this.dslGenericGates.push(edGate);
            }
          } else {
            edGate.type = 'custom';
            if (!this.customizedGates.some(cg => cg.name === rawName)) {
              this.customizedGates.push(edGate);
            }
          }
        }

        // Ordenar basicGates con el orden didáctico preferido
        this.basicGates.sort((a, b) => {
          const idxA = basicPreferredOrder.indexOf(a.name || '');
          const idxB = basicPreferredOrder.indexOf(b.name || '');
          if (idxA !== -1 && idxB !== -1) return idxA - idxB;
          if (idxA !== -1) return -1;
          if (idxB !== -1) return 1;
          return (a.name || '').localeCompare(b.name || '');
        });

        // Ordenar dslGenericGates de forma consistente
        const preferredOrder = ['InitialH', 'Oracle', 'Diffuser', 'MCP', 'Measure', 'Grover', '0', 'Subcircuito_0'];
        this.dslGenericGates.sort((a, b) => {
          const nameA = a.name || '';
          const nameB = b.name || '';
          const idxA = preferredOrder.indexOf(nameA);
          const idxB = preferredOrder.indexOf(nameB);
          if (idxA !== -1 && idxB !== -1) return idxA - idxB;
          if (idxA !== -1) return -1;
          if (idxB !== -1) return 1;
          return nameA.localeCompare(nameB);
        });

        // Asegurarse de que ninguna compuerta genérica o básica quede en customizedGates
        this.customizedGates = this.customizedGates.filter(cg =>
          !this.isGenericDslGate(cg) &&
          !this.basicGates.some(bg => bg.name === cg.name)
        );
      },
      error => {
        this.error = error?.error?.message || error?.message || 'Error loading gates from database';
      }
    );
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

    this.dslGateTemplates = this.dslService.gateTemplates;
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
        const gateData = this.customizedGates.find(g => g.name === name) || this.basicGates?.find(g => g.name === name) || this.dslGenericGates.find(g => g.name === name) || new EdGate(name, qubits.length);
        const gate = gateData.copy();

        gate.qubits = qubits.length;
        (gate as any).gateId = registration.id;
        (gate as any).transactionId = transactionId;
        gate.targetQubits = qubits.slice(1);
        gate.parentQubit = undefined;
        gate.columnIndex = column;

        let totalQ = qubits.length;
        if (transactionId) {
          const siblingRegs = this.gateRegistry.filter(r => r.transactionId === transactionId);
          const allQs = new Set<number>();
          for (const sr of siblingRegs) {
            for (const q of sr.qubits || []) allQs.add(q);
          }
          if (allQs.size > 0) totalQ = allQs.size;
        }

        if ((registration as any).dslParams) {
          (gate as any).dslParams = JSON.parse(JSON.stringify((registration as any).dslParams));
          (gate as any).isDslGeneric = true;
          gate.code = this.generateDslGateCode(name, totalQ, name, (gate as any).dslParams);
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
    if (!this.circuit)
      return new Observable(s => s.error("No circuit"));

    // Generar código limpio sincronizado con las puertas colocadas en la cuadrícula
    this.code = this.buildCircuitQiskitCode();

    const gateCodes: { [name: string]: string } = {};
    for (const bg of this.basicGates || []) {
      if (bg && bg.name && bg.code) {
        gateCodes[bg.name] = bg.code;
      }
    }
    for (const dg of this.dslGenericGates) {
      if (dg && dg.name && dg.code) {
        gateCodes[dg.name] = dg.code;
      }
    }
    for (const tg of this.temporalGates || []) {
      if (tg && tg.name && tg.code) {
        gateCodes[tg.name] = tg.code;
      }
    }
    for (const cg of this.customizedGates) {
      if (cg && cg.name && cg.code) {
        gateCodes[cg.name] = cg.code;
      }
    }
    for (const q of this.circuit.qubits) {
      for (const g of q.gates) {
        if (g && g.name && g.name !== 'I' && g.name !== '0' && g.code) {
          gateCodes[g.name] = g.code;
        }
      }
    }
    for (const reg of this.gateRegistry || []) {
      if (reg.name && reg.name !== 'I' && reg.name !== 'M' && reg.name !== '0') {
        let totalQ = reg.qubits ? reg.qubits.length : 4;
        if (reg.transactionId) {
          const siblingRegs = this.gateRegistry.filter(r => r.transactionId === reg.transactionId);
          const allQs = new Set<number>();
          for (const sr of siblingRegs) {
            for (const q of sr.qubits || []) allQs.add(q);
          }
          if (allQs.size > 0) totalQ = allQs.size;
        }
        const dslParams = reg.dslParams || {};
        const adapted = this.generateDslGateCode(reg.name, totalQ, reg.name, dslParams);
        if (adapted) {
          gateCodes[reg.name] = adapted;
        }
      }
    }

    const payloadTemplateName = (this.manager.selectedTemplate?.code && this.manager.selectedTemplate.code.includes('#INITIALIZE#'))
      ? this.manager.selectedTemplate.fileName
      : (this.manager.templates?.find(t => t.code && t.code.includes('#INITIALIZE#'))?.fileName || 'circuit_editor.template.txt');

    // Resolver dependencias transitivas usando CallNode del AST del DSL
    const rootDefs = new Map<string, { code: string; dslExpression?: string }>();
    const registerRootByName = (name: string, gateObj?: EdGate) => {
      if (!name || name === 'I' || name === 'M' || name === '0' || name.toLowerCase() === 'measure') return;
      const code = gateCodes[name] || gateObj?.code || '';
      if (!code) return;
      const fnName = this.extractFunctionName(code) || this.dslService.getSafeFunctionName(name);
      if (!rootDefs.has(fnName)) {
        const storedGate = this.findStoredGateByNameOrFn(name, fnName);
        rootDefs.set(fnName, {
          code: code.trim(),
          dslExpression: (gateObj as any)?.dslExpression || (storedGate as any)?.dslExpression
        });
      }
    };
    for (const reg of this.gateRegistry || []) {
      if (reg.name) {
        const mainGate = this.circuit.qubits[reg.parentQubit]?.gates[reg.column];
        registerRootByName(reg.name, mainGate);
      }
    }
    for (const q of this.circuit.qubits) {
      for (const g of q.gates) {
        if (g && g.name && g.name !== 'I' && g.name !== '0' && g.parentQubit === undefined) {
          registerRootByName(g.name, g);
        }
      }
    }

    const { orderedDefs: orderedCallNodeDefs, dependencyOrder: dependencyGates } =
      this.resolveGateDependenciesViaCallNode(rootDefs);
    for (const [fnName, fnCode] of orderedCallNodeDefs.entries()) {
      if (!gateCodes[fnName]) {
        gateCodes[fnName] = fnCode;
      }
    }

    const payload = {
      templateName: payloadTemplateName,
      qubitsConfigurationName: this.qubitsConfiguration?.name,
      circuit: this.circuit,
      gateRegistry: this.gateRegistry,
      gateCodes: gateCodes,
      dependencyGates: dependencyGates
    };

    const obs = this.circuitsService.generateCode(payload).pipe(shareReplay(1));
    obs.subscribe({
      next: response => {
        this.responseReceived = response;
        const backendCode: string = response?.CODE || '';
        const hasAllCallNodeDeps = Array.from(orderedCallNodeDefs.keys()).every(
          fnName => new RegExp(`def\\s+${fnName}\\s*\\(`).test(backendCode)
        );
        if (backendCode && backendCode.includes('QuantumCircuit') && !backendCode.includes('# Error loading gate') && hasAllCallNodeDeps) {
          this.code = backendCode;
        } else {
          this.code = this.buildCircuitQiskitCode();
        }
      },
      error: error => {
        console.warn("Backend code generation error, using client-side generated code", error);
        this.code = this.buildCircuitQiskitCode();
      }
    });
    return obs;
  }

  buildCircuitQiskitCode(): string {
    if (!this.circuit) return '';

    // 1. Obtener la plantilla seleccionada o la de defecto (circuit_editor)
    let templateCode = this.manager.selectedTemplate?.code;
    if (!templateCode || !templateCode.includes('#INITIALIZE#')) {
      const foundTpl = this.manager.templates?.find(t => t.code && t.code.includes('#INITIALIZE#'));
      if (foundTpl && foundTpl.code) {
        templateCode = foundTpl.code;
      }
    }
    if (!templateCode || templateCode.trim().length === 0) {
      templateCode = `from qiskit import QuantumRegister, ClassicalRegister, QuantumCircuit
import math

qubits = #QUBITS#
outputQubits = #OUTPUT_QUBITS#


shots = #SHOTS#
	  
ONE = [0, 1]
ZERO = [1, 0]

#INITIALIZE#

startQubit = qubits-outputQubits

circuit = QuantumCircuit(qubits, outputQubits)

#CALCULUS#


'''
#Uncomment for measuring all the qubits

for j in range(startQubit, qubits) :
	circuit.measure(j, qubits-j-1)
'''

for j in range(startQubit, qubits) :
	circuit.measure(j, j)


'''
from qiskit_aer import AerSimulator
from qiskit import transpile
import matplotlib.pyplot as plt
from qiskit.visualization import plot_histogram

backend = AerSimulator()

transpiled_circuit = transpile(circuit, backend)
job = backend.run(transpiled_circuit, shots = shots)
result = job.result()
counts = result.get_counts()
print(counts)

filtered_counts = {state: count for state, count in counts.items() if count > 0.1 * shots}

plot_histogram(filtered_counts)
plt.show()

#expanded = circuit.decompose(reps=2)   # Esto es para pintar el circuit. A mayor reps, más detalla.
#print(expanded)
'''`;
    }

    // 2. Determinar número de cúbits usados
    let maxQubitIndex = -1;
    if (this.gateRegistry && this.gateRegistry.length > 0) {
      for (const reg of this.gateRegistry) {
        if (reg.qubits) {
          for (const q of reg.qubits) {
            if (q > maxQubitIndex) maxQubitIndex = q;
          }
        }
      }
    }
    for (let i = 0; i < this.circuit.qubits.length; i++) {
      for (let j = 0; j < (this.circuit.columns || 0); j++) {
        const g = this.circuit.qubits[i].gates[j];
        if (g && g.name !== 'I' && (g.parentQubit === undefined || g.name !== '0')) {
          if (i > maxQubitIndex) maxQubitIndex = i;
        }
      }
    }
    const totalQubits = maxQubitIndex >= 0
      ? (maxQubitIndex + 1)
      : Math.min(this.circuit?.qubits.length || 4, 4);

    // 3. Recopilar operaciones ordenadas por columna y cúbit inicial consolidando transacciones
    const operations: { column: number; name: string; qubits: number[]; minQubit: number; gate?: EdGate; dslParams?: any }[] = [];
    const processedTransactions = new Set<string>();

    const registryMap = new Map<string, { column: number; name: string; qubits: Set<number>; minQubit: number; gate?: EdGate; dslParams?: any }>();

    for (const reg of this.gateRegistry || []) {
      const tid = reg.transactionId || `${reg.column}_${reg.parentQubit}_${reg.name}`;
      if (!registryMap.has(tid)) {
        const mainGate = this.circuit.qubits[reg.parentQubit]?.gates[reg.column];
        const minQ = reg.qubits && reg.qubits.length > 0 ? Math.min(...reg.qubits) : reg.parentQubit;
        registryMap.set(tid, {
          column: reg.column,
          name: reg.name,
          qubits: new Set<number>(reg.qubits || []),
          minQubit: minQ,
          gate: mainGate,
          dslParams: (reg as any).dslParams || (mainGate as any)?.dslParams
        });
      } else {
        const item = registryMap.get(tid)!;
        if ((reg as any).dslParams && !item.dslParams) item.dslParams = (reg as any).dslParams;
        if (reg.qubits) {
          for (const q of reg.qubits) {
            item.qubits.add(q);
          }
          const minQ = Math.min(...reg.qubits);
          if (minQ < item.minQubit) item.minQubit = minQ;
        }
      }
    }

    for (const [tid, item] of registryMap.entries()) {
      processedTransactions.add(tid);
      const sortedQubits = Array.from(item.qubits).sort((a, b) => a - b);
      operations.push({
        column: item.column,
        name: item.name,
        qubits: sortedQubits,
        minQubit: item.minQubit,
        gate: item.gate,
        dslParams: item.dslParams || (item.gate as any)?.dslParams
      });
    }

    // Puertas individuales que no estén en gateRegistry
    const circuitFallbackMap = new Map<string, any>();
    for (let j = 0; j < (this.circuit.columns || 0); j++) {
      for (let i = 0; i < this.circuit.qubits.length; i++) {
        const g = this.circuit.qubits[i].gates[j];
        if (g && g.name !== 'I' && (g.parentQubit === undefined || g.name !== '0')) {
          const tid = (g as any).transactionId;
          if (tid && processedTransactions.has(tid)) {
            continue;
          }
          if (tid && circuitFallbackMap.has(tid)) {
            const item = circuitFallbackMap.get(tid);
            item.qubits.push(i);
            if (g.targetQubits) item.qubits.push(...g.targetQubits);
            item.qubits.sort((a: number, b: number) => a - b);
            if ((g as any).dslParams && !item.dslParams) item.dslParams = (g as any).dslParams;
          } else {
            const targetQubits = g.targetQubits ? [i, ...g.targetQubits] : [i];
            targetQubits.sort((a, b) => a - b);
            const op = {
              column: j,
              name: g.name || '',
              qubits: targetQubits,
              minQubit: i,
              gate: g,
              dslParams: (g as any).dslParams
            };
            if (tid) circuitFallbackMap.set(tid, op);
            operations.push(op);
          }
        }
      }
    }

    operations.sort((a, b) => {
      if (a.column !== b.column) return a.column - b.column;
      return a.minQubit - b.minQubit;
    });

    // 4. Generar definiciones para #INITIALIZE#
    const initializeDefs = new Map<string, string>(); // fnName -> code
    const gateToFnMap = new Map<string, string>(); // gateName -> fnName

    for (const op of operations) {
      const gName = op.name;
      const dslParams = op.dslParams || (op.gate as any)?.dslParams;
      const isGeneric = Boolean(
        (op.gate as any)?.isGeneric ||
        (op.gate as any)?.isDslGeneric ||
        (op.gate as any)?.isTemporal ||
        (op.gate as any)?.isBasicGate ||
        this.basicGates?.some(bg => bg.name === gName) ||
        this.dslGenericGates.some(dg => dg.name === gName) ||
        this.temporalGates?.some(tg => tg.name === gName) ||
        (dslParams && (dslParams.targets !== undefined || dslParams.value !== undefined))
      );

      if (gName === 'I' || gName === 'M' || gName.toLowerCase() === 'measure' || (!isGeneric && (gName === 'H' || gName === 'X'))) {
        continue;
      }

      let code = '';
      if (isGeneric) {
        code = this.generateDslGateCode(gName, op.qubits.length, gName, dslParams);
        if (!code && op.gate?.code) code = op.gate.code;
        if (!code && this.basicGates?.find(bg => bg.name === gName)?.code) {
          code = this.basicGates.find(bg => bg.name === gName)!.code;
        }
        if (!code && this.temporalGates?.find(tg => tg.name === gName)?.code) {
          code = this.temporalGates.find(tg => tg.name === gName)!.code;
        }
      } else {
        code = op.gate?.code || this.customizedGates.find(cg => cg.name === gName)?.code || this.temporalGates?.find(tg => tg.name === gName)?.code || '';
      }

      if (code) {
        let fnName = this.extractFunctionName(code);
        if (!fnName) {
          fnName = this.getSafeFunctionName(gName);
        }
        gateToFnMap.set(gName, fnName);
        if (!initializeDefs.has(fnName)) {
          initializeDefs.set(fnName, code.trim());
        }
      }
    }

    // 4b. Resolución transitiva/recursiva de dependencias para #INITIALIZE# usando CallNode del AST
    const rootDefs = new Map<string, { code: string; dslExpression?: string }>();
    for (const [fnName, codeStr] of initializeDefs.entries()) {
      const matchingOp = operations.find(op => (gateToFnMap.get(op.name) || this.getSafeFunctionName(op.name)) === fnName);
      const storedGate = this.findStoredGateByNameOrFn(matchingOp?.name || '', fnName);
      rootDefs.set(fnName, {
        code: codeStr,
        dslExpression: (matchingOp?.gate as any)?.dslExpression || (storedGate as any)?.dslExpression
      });
    }
    const { orderedDefs: allInitializeDefs } = this.resolveGateDependenciesViaCallNode(rootDefs);

    // 5. Generar llamadas en #CALCULUS# y #MEASURES#
    const calculusLines: string[] = [];
    const measureLines: string[] = [];

    for (const op of operations) {
      const gName = op.name;
      const qubitsStr = op.qubits.join(', ');
      const dslParams = op.dslParams || (op.gate as any)?.dslParams;
      const isGeneric = Boolean(
        (op.gate as any)?.isGeneric ||
        (op.gate as any)?.isDslGeneric ||
        (op.gate as any)?.isTemporal ||
        (op.gate as any)?.isBasicGate ||
        this.basicGates?.some(bg => bg.name === gName) ||
        this.dslGenericGates.some(dg => dg.name === gName) ||
        this.temporalGates?.some(tg => tg.name === gName) ||
        (dslParams && (dslParams.targets !== undefined || dslParams.value !== undefined))
      );

      if (gName === 'H' && !isGeneric) {
        for (const q of op.qubits) {
          calculusLines.push(`circuit.h(${q})`);
        }
      } else if (gName === 'X' && !isGeneric) {
        for (const q of op.qubits) {
          calculusLines.push(`circuit.x(${q})`);
        }
      } else if (gName === 'M' || gName.toLowerCase() === 'measure') {
        const dslOrder = (op.gate as any)?.dslParams?.order;
        const order = dslOrder ? dslOrder : '-'; // Default is reverse bit mapping (qubits - q - 1)
        for (let idx = 0; idx < op.qubits.length; idx++) {
          const q = op.qubits[idx];
          const targetBit = order === '+' ? q : (totalQubits - q - 1);
          calculusLines.push(`circuit.measure(${q}, ${targetBit})`);
          measureLines.push(`circuit.measure(${q}, ${targetBit})`);
        }
      } else {
        let fnName = gateToFnMap.get(gName);
        if (!fnName) {
          fnName = this.getSafeFunctionName(gName);
        }
        const defCode = initializeDefs.get(fnName);
        let callArgs = '';
        if (defCode) {
          const fnDefMatch = defCode.match(/def\s+[^\(\r\n]+?\s*\((.*?)\)/);
          if (fnDefMatch && fnDefMatch[1] && fnDefMatch[1].trim().length > 0) {
            const paramsStr = fnDefMatch[1];
            const nQubits = op.qubits.length;
            const dslParams = op.dslParams || (op.gate as any)?.dslParams;

            let aVal = dslParams && (dslParams.targets !== undefined ? dslParams.targets : dslParams.value);
            if (aVal === undefined) {
              const aDefMatch = paramsStr.match(/a\s*=\s*(\[?[0-9,\s]+\]?)/);
              if (aDefMatch) aVal = aDefMatch[1];
              else aVal = [2];
            }
            const aArr = Array.isArray(aVal) ? aVal : (typeof aVal === 'string' ? aVal.replace(/[\[\]]/g, '').split(',').map((s: string) => parseInt(s.trim(), 10)).filter((n: number) => !isNaN(n)) : [aVal]);

            let kVal = dslParams?.iterations ?? dslParams?.k;
            if (kVal === undefined) {
              const kDefMatch = paramsStr.match(/k\s*=\s*(\d+)/);
              if (kDefMatch) kVal = parseInt(kDefMatch[1], 10);
              else kVal = 2;
            }

            let mVal = dslParams && dslParams.value !== undefined ? dslParams.value : undefined;
            if (mVal === undefined) {
              const oracleOps = operations.filter(o => o.name === 'Oracle');
              const idx = oracleOps.indexOf(op);
              mVal = (idx % 2 === 0) ? 4 : 9;
            }

            const rawParamParts = paramsStr.split(/,(?![^\[]*\])/);
            const argList: string[] = [];
            for (const part of rawParamParts) {
              const paramName = part.split('=')[0].trim();
              if (paramName === 'n') {
                argList.push(`${nQubits}`);
              } else if (paramName === 'a') {
                argList.push(`[${aArr.join(', ')}]`);
              } else if (paramName === 'k') {
                argList.push(`${kVal}`);
              } else if (paramName === 'm') {
                argList.push(`${mVal !== undefined ? mVal : 2}`);
              }
            }
            if (argList.length === 0 && paramsStr.includes('n')) {
              argList.push(`${nQubits}`);
            }
            callArgs = argList.join(', ');
          }
        }
        calculusLines.push(`circuit.append(${fnName}(${callArgs}), [${qubitsStr}])`);
      }
    }

    const initializeStr = Array.from(allInitializeDefs.values()).join('\n\n\n');
    const calculusStr = calculusLines.join('\n');
    const measuresStr = measureLines.join('\n');

    // 6. Sustituir tokens en la plantilla
    let finalCode = templateCode;
    finalCode = finalCode.replace(/^from\s+math\s+import\s+pi\s*$/gm, 'import math');
    finalCode = finalCode.replace(/#QUBITS#/g, String(totalQubits));
    finalCode = finalCode.replace(/#OUTPUT_QUBITS#/g, String(totalQubits));
    finalCode = finalCode.replace(/#SHOTS#/g, '1000');
    finalCode = finalCode.replace(/#INITIALIZE#/g, initializeStr);
    finalCode = finalCode.replace(/#CALCULUS#/g, calculusStr);
    finalCode = finalCode.replace(/#MEASURES#/g, measuresStr);

    // Descomentar el bloque de medición directa circuit.measure(j, j) cuando no haya medidas explícitas en la cuadrícula
    if (measureLines.length === 0) {
      finalCode = finalCode.replace(
        /'''\s*\r?\n(?:#[^\r\n]*\r?\n)*\s*for\s+j\s+in\s+range\(startQubit,\s*qubits\)\s*:\s*\r?\n\s*circuit\.measure\(j,\s*j\)\s*\r?\n'''/g,
        'for j in range(startQubit, qubits) :\n\tcircuit.measure(j, j)'
      );
    }

    if (this.qubitsConfiguration && this.qubitsConfiguration.matrix) {
      const sliceEnd = Math.min(totalQubits, this.qubitsConfiguration.matrix.length);
      const layoutList = this.qubitsConfiguration.matrix.slice(0, sliceEnd);
      finalCode = finalCode.replace(/#QUBITS_LAYOUT#/g, layoutList.join(', '));
    } else {
      finalCode = finalCode.replace(/, initial_layout=\[#QUBITS_LAYOUT#\]\)/g, ')');
      finalCode = finalCode.replace(/#QUBITS_LAYOUT#/g, '');
    }

    return finalCode;
  }

  private sanitizePythonIdentifier(rawName: string): string {
    const cleaned = (rawName || '').trim().replace(/[^A-Za-z0-9_]/g, '_');
    if (!cleaned || /^\d/.test(cleaned)) {
      return 'get_' + cleaned;
    }
    return cleaned;
  }

  extractFunctionName(code: string): string | null {
    if (!code) return null;
    const match = code.match(/^\s*def\s+([^\(\r\n]+?)\s*\(/m);
    return match ? this.sanitizePythonIdentifier(match[1]) : null;
  }

  private findStoredGateByNameOrFn(gateName: string, fnName: string): EdGate | undefined {
    const pools = [
      ...(this.dslGenericGates || []),
      ...(this.basicGates || []),
      ...(this.customizedGates || []),
      ...(this.temporalGates || [])
    ];
    return pools.find(g => {
      if (!g) return false;
      if (gateName && g.name === gateName) return true;
      if (g.code && this.extractFunctionName(g.code) === fnName) return true;
      if (g.name && this.dslService.getSafeFunctionName(g.name) === fnName) return true;
      return false;
    });
  }

  /**
   * Resuelve transitivamente las dependencias de puertas recorriendo los nodos CallNode
   * del AST del DSL (en orden post-orden DFS: primero las dependencias, luego quien las invoca).
   */
  private resolveGateDependenciesViaCallNode(
    rootDefs: Map<string, { code: string; dslExpression?: string }>
  ): { orderedDefs: Map<string, string>; dependencyOrder: string[] } {
    const availableDefs = new Map<string, { code: string; dslExpression?: string }>();
    const availableDefsLower = new Map<string, string>(); // lower(fn) -> canonical fn
    const registerAvailableGate = (g: EdGate) => {
      if (!g || !g.code) return;
      const entry = { code: g.code.trim(), dslExpression: (g as any).dslExpression as string | undefined };
      const fn = this.extractFunctionName(entry.code);
      if (fn && !availableDefs.has(fn)) {
        availableDefs.set(fn, entry);
        availableDefsLower.set(fn.toLowerCase(), fn);
      }
      if (g.name) {
        const safeFn = this.dslService.getSafeFunctionName(g.name);
        if (safeFn && !availableDefs.has(safeFn)) {
          availableDefs.set(safeFn, entry);
          availableDefsLower.set(safeFn.toLowerCase(), safeFn);
        }
      }
    };

    (this.dslGenericGates || []).forEach(registerAvailableGate);
    (this.basicGates || []).forEach(registerAvailableGate);
    (this.customizedGates || []).forEach(registerAvailableGate);
    (this.temporalGates || []).forEach(registerAvailableGate);

    const orderedDefs = new Map<string, string>();
    const dependencyOrder: string[] = [];
    const visiting = new Set<string>();
    const visited = new Set<string>();

    const lookupEntry = (fnName: string): { canonicalFn: string; entry: { code: string; dslExpression?: string } } | null => {
      const root = rootDefs.get(fnName);
      if (root && root.code) return { canonicalFn: fnName, entry: root };
      const avail = availableDefs.get(fnName);
      if (avail && avail.code) return { canonicalFn: fnName, entry: avail };
      const lowerKey = availableDefsLower.get(fnName.toLowerCase());
      if (lowerKey && availableDefs.has(lowerKey)) {
        return { canonicalFn: lowerKey, entry: availableDefs.get(lowerKey)! };
      }
      const fallback = this.getFallbackBasicGateCode(fnName);
      return fallback ? { canonicalFn: fnName, entry: { code: fallback.trim() } } : null;
    };

    const extractCallsForEntry = (entry: { code: string; dslExpression?: string }): { calls: string[]; fromExplicitDsl: boolean } => {
      // 1. Intentar primero desde la expresión DSL directa (AST -> CallNode)
      const explicitExpr = (entry.dslExpression || '').trim();
      if (explicitExpr) {
        try {
          const calls = this.dslService.extractCalledGates(explicitExpr);
          if (calls.length > 0) {
            return { calls, fromExplicitDsl: true };
          }
        } catch {
          // Si falla el parseo de dslExpression, intentar decompilar el código Python
        }
      }

      // 2. Decompilar el código Python a expresión DSL y recorrer sus CallNode en el AST
      try {
        const decompiledExpr = (this.dslService.decompilePythonToDsl(entry.code).expression || '').trim();
        if (decompiledExpr) {
          const calls = this.dslService.extractCalledGates(decompiledExpr);
          return { calls, fromExplicitDsl: false };
        }
      } catch {
        // Ignorar si no se pudo parsear
      }

      return { calls: [], fromExplicitDsl: false };
    };

    const resolveDfs = (fnName: string) => {
      if (!fnName || visited.has(fnName) || visiting.has(fnName)) return;
      const found = lookupEntry(fnName);
      if (!found) {
        // Aunque el frontend no tenga el código localmente, enviar el nombre al backend por si existe en BD
        visited.add(fnName);
        if (!dependencyOrder.includes(fnName)) {
          dependencyOrder.push(fnName);
        }
        return;
      }

      const { canonicalFn, entry } = found;
      if (visited.has(canonicalFn) || visiting.has(canonicalFn)) return;

      visiting.add(canonicalFn);

      const { calls, fromExplicitDsl } = extractCallsForEntry(entry);
      for (const callName of calls) {
        const calledFn = this.dslService.getSafeFunctionName(callName);
        if (!calledFn || calledFn === canonicalFn) continue;
        // Si viene de decompilación, verificar que la función realmente se invoca en el código Python
        // (evita incluir getH/getX cuando la puerta usa U.h(i)/U.x(i) inline)
        if (!fromExplicitDsl && !new RegExp(`\\b${calledFn}\\s*\\(`).test(entry.code)) {
          continue;
        }
        resolveDfs(calledFn);
      }

      visiting.delete(canonicalFn);
      visited.add(canonicalFn);
      orderedDefs.set(canonicalFn, entry.code.trim());
      if (!dependencyOrder.includes(canonicalFn)) {
        dependencyOrder.push(canonicalFn);
      }
    };

    for (const fnName of rootDefs.keys()) {
      resolveDfs(fnName);
    }

    // Saneamiento final de las funciones emitidas (cabeceras def, llamadas U.get*, math.pi y aridad de llamadas)
    const paramCounts = new Map<string, number>();
    for (const [fn, code] of orderedDefs.entries()) {
      const cleaned = this.sanitizePythonGateDef(code);
      orderedDefs.set(fn, cleaned);
      paramCounts.set(fn, this.extractParamCount(cleaned));
    }
    for (const [fn, code] of orderedDefs.entries()) {
      orderedDefs.set(fn, this.sanitizePythonGateDef(code, paramCounts));
    }

    return { orderedDefs, dependencyOrder };
  }

  private extractParamCount(code: string): number {
    const match = (code || '').match(/def\s+[^\(\r\n]+?\s*\(([^)]*)\)/);
    if (!match || !match[1].trim()) return 0;
    const parts = match[1].split(/,(?![^\[]*\])/).map(p => p.trim()).filter(Boolean);
    return parts.length;
  }

  private sanitizePythonGateDef(code: string, knownParamCounts?: Map<string, number>): string {
    if (!code) return '';
    let result = code.trim();

    // 1. Sanear nombre de función (espacios o caracteres inválidos) y parámetros duplicados o inválidos en def
    result = result.replace(/^(def\s+)([^\(\r\n]+?)(\s*\()([^)]*)(\)\s*:)/m, (_full, defKw, rawFnName, _openParen, paramsStr, suffix) => {
      const safeFnName = this.sanitizePythonIdentifier(rawFnName);
      if (!paramsStr.trim()) return `${defKw}${safeFnName}(${suffix}`;
      const seen = new Set<string>();
      const validParts: string[] = [];
      for (const rawPart of paramsStr.split(/,(?![^\[]*\])/)) {
        const part = rawPart.trim();
        if (!part) continue;
        const paramName = part.split('=')[0].trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(paramName)) continue;
        if (seen.has(paramName)) continue;
        seen.add(paramName);
        validParts.push(part);
      }
      return `${defKw}${safeFnName}(${validParts.join(', ')}${suffix}`;
    });

    // 1b. Reemplazar referencias heredadas a circuits[0]. / circuit. por la variable local de QuantumCircuit (ej. U.)
    const localCircMatch = result.match(/^[ \t]*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*QuantumCircuit\s*\(/m);
    if (localCircMatch && localCircMatch[1]) {
      const localVar = localCircMatch[1];
      result = result.replace(/\bcircuits\[\d+\]\./g, `${localVar}.`);
      if (localVar !== 'circuit') {
        result = result.replace(/\bcircuit\./g, `${localVar}.`);
      }
    }

    // 1c. Eliminar barreras dentro de funciones que devuelven .to_gate() (Qiskit no permite 'barrier' en un Gate)
    if (result.includes('.to_gate(')) {
      result = result.replace(/^[ \t]*[A-Za-z_][A-Za-z0-9_]*\.barrier[ \t]*\([^)]*\)[ \t]*(?:\r?\n)?/gm, '');
    }

    // 2. Corregir llamadas erróneas tipo U.getMCP_p(...) -> U.append(getMCP_p(n), list(range(n)))
    result = result.replace(/^([ \t]*)(U|qc)\.(get[A-Za-z0-9_]+)\s*\([^)]*\)\s*$/gm, '$1$2.append($3(n), list(range(n)))');

    // 3. Corregir U.append(getFoo(...)) sin lista de qubits -> añadir , list(range(n))
    result = result.replace(/\b(U|qc)\.append\(\s*(get[A-Za-z0-9_]+\s*\([^)]*\))\s*\)/g, '$1.append($2, list(range(n)))');

    // 4. Normalizar 3.141592653589793 y pi suelto a math.pi
    result = result.replace(/3\.141592653589793/g, 'math.pi');
    result = result.replace(/(?<![.\w])pi(?![\w])/g, 'math.pi');

    // 5. Ajustar aridad de llamadas getFoo(arg1, arg2, ...) si excede los parámetros de def getFoo(...)
    if (knownParamCounts && knownParamCounts.size > 0) {
      result = result.replace(/\b(get[A-Za-z0-9_]+)\s*\(([^()]*)\)/g, (full, calledFn, argsStr, offset, fullStr) => {
        const before = fullStr.slice(Math.max(0, offset - 8), offset);
        if (/\bdef\s+$/.test(before)) return full;
        const expectedCount = knownParamCounts.get(calledFn);
        if (expectedCount === undefined) return full;
        const args = argsStr.trim() ? argsStr.split(/,(?![^\[]*\])/).map((a: string) => a.trim()).filter(Boolean) : [];
        if (args.length > expectedCount) {
          return `${calledFn}(${args.slice(0, expectedCount).join(', ')})`;
        }
        return full;
      });
    }

    return result;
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
      dslParams: (gate as any).dslParams ? JSON.parse(JSON.stringify((gate as any).dslParams)) : undefined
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
        alert(`This gate only requires ${this.selectedGate!.qubits} qubits.`);
        return;
      }
      this.selectedQubitsForGate.push(index);
    } else {
      this.selectedQubitsForGate = this.selectedQubitsForGate.filter(i => i !== index);
    }
  }

  confirmGatePlacement(selectedQubits: number[], column: number) {

    if (!this.selectedGate || this.pendingColumn === null) return;

    const selected = [...this.selectedQubitsForGate].sort((a, b) => a - b);

    if (selected.length === 0) {
      alert("Please select at least one qubit.");
      return;
    }

    if (selected.length !== this.selectedGate.qubits) {
      alert(`This gate requires ${this.selectedGate.qubits} qubits.`);
      return;
    }

    const transactionId = `T-${Date.now()}`;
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
        dslParams: (gate as any).dslParams ? JSON.parse(JSON.stringify((gate as any).dslParams)) : undefined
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
    this.showGatePlacementModal = false;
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
    this.gateMselected = false;
    if (this.selectedGate === gate) {
      this.selectedGate = undefined;
    } else {
      this.selectedGate = gate;
    }
  }

  selectMeasurementGate() {
    if (!this.circuit)
      return;
    const mGate = this.defaultGates.find(g => g.name === 'M');
    if (!mGate) return;

    if (this.selectedGate === mGate) {
      this.gateMselected = false;
      this.selectedGate = undefined;
    } else {
      this.selectedGate = mGate;
      this.gateMselected = true;
      this.selectedGate.description = 'Measure qubit';
      //this.selectedGate.code = 'circuit.measure(' + this.circuit.qubits.length + ', ' + this.circuit.qubits.length + ')';
      this.selectedGate.code = 'circuit.measure(i, ' + (this.circuit.qubits.length) + ' - i - 1)';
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

  removeGate(qubit: number, column: number) {
    if (!this.circuit) return;

    const clickedGate = this.circuit.qubits[qubit].gates[column];
    if (!clickedGate || clickedGate.name === 'I' || (clickedGate.parentQubit !== undefined && clickedGate.name === '0')) return;

    const transactionId = (clickedGate as any).transactionId;

    if (!transactionId) {
      console.error("Clicked gate is missing the transaction ID.");
      return;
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
    this.code = this.buildCircuitQiskitCode();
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
    if (this.defaultGates.some(dg => dg.name === this.selectedGate!.name)) return true;
    for (let i = 0; i < this.customizedGates.length; i++) {
      if (this.selectedGate!.name === this.customizedGates[i].name) {
        return true;
      }
    }
    return false;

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

  showMeasurementCodeGate() {
    const mGate = this.defaultGates.find(g => g.name === 'M');
    if (mGate) {
      this.selectedGate = mGate;
      this.selectedGate.description = 'Measure this qubit';
      //this.selectedGate.code = 'circuit.measure(' + (this.circuit ? this.circuit.qubits.length : 'qubits') + ', ' + (this.circuit ? this.circuit.qubits.length : 'qubits') + ')';
      this.selectedGate.code = 'circuit.measure(i, ' + (this.circuit ? this.circuit.qubits.length : 'qubits') + ' - i - 1)';
      this.modalCodigoGate = true;
    }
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

    for (let i = 0; i < qubitsLength; i++) {
      const gate = this.circuit.qubits[i].gates[column];

      if (gate && gate.name === "I") {
        available.push(i);
      }
    }

    return available;
  }


  selectedColumn: number | null = null;

  openPlacementChoice(startQubit: number, column: number) {
    if (!this.selectedGate) return;

    if ((this.selectedGate as any).isDslGeneric && !(this.selectedGate as any).isTemporal) {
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

    this.code = this.buildCircuitQiskitCode();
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
      qubitsConfigName: this.selectedQubitsConfigurationName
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
              this.mensajeTemporal2 = `Project "${project.name}" loaded!`;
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

  openDslInlineHelp(tab: 'overview' | 'template' | 'dsl' | 'code' | 'metadata' = 'overview') {
    this.dslHelpActiveTab = tab;
    this.showDslInlineHelp = true;
  }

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

  openDslFloatingHelp(tab: 'overview' | 'template' | 'dsl' | 'code' | 'metadata' = 'overview') {
    this.openDslInlineHelp(tab);
  }

  toggleDslFloatingHelp(tab: 'overview' | 'template' | 'dsl' | 'code' | 'metadata' = 'overview') {
    this.toggleDslInlineHelp(tab);
  }

  closeDslFloatingHelp() {
    this.closeDslInlineHelp();
  }

  setDslHelpTab(tab: 'overview' | 'template' | 'dsl' | 'code' | 'metadata') {
    this.dslHelpActiveTab = tab;
  }

  toggleDslHelp(section: string) {
    this.toggleDslInlineHelp(section as any);
  }

  isDslHelpOpen(section: string): boolean {
    return this.showDslInlineHelp && this.dslHelpActiveTab === section;
  }

  closeDslHelp(section: string) {
    if (this.dslHelpActiveTab === section) {
      this.closeDslInlineHelp();
    }
  }

  closeDslModal() {
    this.mostrarModalDsl = false;
    this.showDslInlineHelp = false;
  }

  openDslModal() {
    this.mostrarModalDsl = true;
    this.showDslInlineHelp = false;
    this.dslEditorTab = 'dsl';
    this.dslPaletteCategory = 'common';
    this.dslBasicSubCategory = 'all';
    this.showDslCodePreview = false;
    this.loadDslTokenUsage();
    if (!this.dslGateTemplates || this.dslGateTemplates.length === 0) {
      this.dslGateTemplates = this.dslService.gateTemplates;
    }
    if (!this.newDslGateCode) {
      this.onDslTemplateChange('diffuser');
    }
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
          this.dslTokenUsageList = parsed.filter((item: any) => !item?.token?.trim().startsWith('if('));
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
    this.dslTokenUsageList = [
      { token: ' · ', label: '·', category: 'control', count: 12, lastUsed: now - 1000 },
      { token: '[ ]{k}', label: '[ ]{k}', category: 'control', count: 9, lastUsed: now - 2000 },
      { token: 'H(n)', label: 'H(n)', category: 'basic', count: 11, lastUsed: now - 4000 },
      { token: 'X(n)', label: 'X(n)', category: 'basic', count: 10, lastUsed: now - 5000 },
      { token: 'CX(n)', label: 'CX(n)', category: 'basic', count: 8, lastUsed: now - 6000 },
      { token: 'CZ(n)', label: 'CZ(n)', category: 'basic', count: 7, lastUsed: now - 7000 },
      { token: 'Swap(n)', label: 'Swap(n)', category: 'basic', count: 5, lastUsed: now - 8000 },
      { token: 'Oracle(n, [a])', label: 'Oracle(n, [a])', category: 'block', count: 8, lastUsed: now - 9000 },
      { token: 'Diffuser(n)', label: 'Diffuser(n)', category: 'block', count: 7, lastUsed: now - 10000 },
    ];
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
    const cleanToken = token;
    const norm = token.trim();

    if (!this.dslTokenUsageList || this.dslTokenUsageList.length === 0) {
      this.initDefaultDslTokenUsage();
    }

    const existing = this.dslTokenUsageList.find(t => t.token.trim() === norm);
    if (existing) {
      existing.count += 1;
      existing.lastUsed = Date.now();
    } else {
      const cat = this.getDslTokenCategory(token);
      const lbl = this.getDslTokenLabel(token);
      this.dslTokenUsageList.push({
        token: cleanToken,
        label: lbl,
        category: cat,
        count: 1,
        lastUsed: Date.now()
      });
    }
    this.saveDslTokenUsage();
  }

  getDslTokenCategory(token: string): 'control' | 'basic' | 'block' {
    const t = token.trim();
    if (t === '·' || t.startsWith('[ ]')) {
      return 'control';
    }
    if (t.startsWith('Oracle') || t.startsWith('Diffuser') || t.startsWith('MCP') ||
        t.startsWith('Binary') || t.startsWith('Measure') || t.startsWith('Grover')) {
      return 'block';
    }
    return 'basic';
  }

  getDslTokenLabel(token: string): string {
    const t = token.trim();
    if (t === '·') return '·';
    if (t.startsWith('[ ]{k}')) return '[ ]{k}';
    return t;
  }

  recordTokensFromExpression(expr: string) {
    if (!expr) return;
    if (expr.includes('·') || expr.includes('*')) {
      this.recordDslTokenUsage(' · ');
    }
    if (/\[.*?\]\s*\{.*?\}/.test(expr)) {
      this.recordDslTokenUsage('[ ]{k}');
    }
    const callRegex = /([A-Za-z0-9_√†⁻¹½¼^]+)\s*\((.*?)\)/g;
    let match;
    while ((match = callRegex.exec(expr)) !== null) {
      const gateName = match[1];
      const token = this.resolveCanonicalToken(gateName);
      if (token) {
        this.recordDslTokenUsage(token);
      }
    }
  }

  resolveCanonicalToken(name: string): string {
    const clean = name.trim();
    if (clean === 'Oracle' || clean === 'O') return 'Oracle(n, [a])';
    if (clean === 'Diffuser' || clean === 'D') return 'Diffuser(n)';
    if (clean === 'MCP') return 'MCP(n, pi, n-1)';
    if (clean === 'Binary') return 'Binary(n, m)';
    if (clean === 'Measure' || clean === 'M') return "Measure(n, '+')";
    if (clean === 'Grover') return 'Grover(n, [a], k)';

    const bg = this.basicGates?.find(g => g.name?.toLowerCase() === clean.toLowerCase());
    if (bg && bg.name) {
      return `${bg.name}(n)`;
    }
    return `${clean}(n)`;
  }

  setDslEditorTab(tab: 'dsl' | 'code') {
    this.dslEditorTab = tab;
  }

  setDslPaletteCategory(cat: 'common' | 'control' | 'basic' | 'blocks') {
    this.dslPaletteCategory = cat;
  }

  setDslBasicSubCategory(sub: 'all' | 'half' | 'quarter' | 'eighth' | 'controlled' | 'rotations') {
    this.dslBasicSubCategory = sub;
  }

  toggleDslCodePreview() {
    this.showDslCodePreview = !this.showDslCodePreview;
  }

  onDslTemplateChange(templateId: string) {
    this.selectedDslTemplateId = templateId;
    const template = this.dslService.gateTemplates.find(t => t.id === templateId);
    if (template) {
      this.newDslGateName = template.gateName;
      this.newDslGateDesc = template.description;
      this.newDslGateExpression = template.expression;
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
    this.regenerateDslGateCode();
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

  onDslCodeChange() {
    if (this.isSyncingDsl) return;
    this.isSyncingDsl = true;
    try {
      if (!this.newDslGateCode || !this.newDslGateCode.trim()) {
        this.newDslGateExpression = '';
        this.dslCompileError = '';
        return;
      }
      const decompiled = this.dslService.decompilePythonToDsl(this.newDslGateCode);
      if (decompiled && decompiled.expression) {
        this.newDslGateExpression = decompiled.expression;
        this.dslCompileError = '';
      }
      if (decompiled && decompiled.gateName && decompiled.gateName !== 'CustomGate' && decompiled.gateName !== '0') {
        this.newDslGateName = decompiled.gateName;
      }
    } catch (err: any) {
      // Ignorar errores transitorios mientras el usuario escribe en el código
    } finally {
      this.isSyncingDsl = false;
    }
  }

  insertDslToken(token: string) {
    this.recordDslTokenUsage(token);
    if (!this.newDslGateExpression) {
      this.newDslGateExpression = '';
    }
    const trimmed = this.newDslGateExpression.trim();
    if (token === ' · ') {
      if (trimmed && !trimmed.endsWith('·') && !trimmed.endsWith('=')) {
        this.newDslGateExpression += ' · ';
      }
    } else if (token.startsWith('[ ]{k}')) {
      if (trimmed && !trimmed.endsWith('·') && !trimmed.endsWith('=') && !trimmed.endsWith('[')) {
        this.newDslGateExpression += ' · ' + token;
      } else {
        this.newDslGateExpression += (trimmed ? ' ' : '') + token;
      }
    } else {
      if (trimmed && !trimmed.endsWith('·') && !trimmed.endsWith('=') && !trimmed.endsWith('[')) {
        this.newDslGateExpression += ' · ' + token;
      } else {
        this.newDslGateExpression += (trimmed && !trimmed.endsWith(' ') ? ' ' : '') + token;
      }
    }
    this.onDslExpressionChange();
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
        this.newDslGateName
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
    const codeToSave = this.newDslGateCode && this.newDslGateCode.trim()
      ? this.newDslGateCode
      : this.dslService.generateGenericGateCode(this.newDslGateExpression, cleanName);

    const edGate = new EdGate(cleanName, 4);
    edGate.description = this.newDslGateDesc.trim() || `Generic quantum gate ${cleanName} (DSL)`;
    edGate.code = codeToSave;
    edGate.isGeneric = true;
    (edGate as any).isDslGeneric = true;
    (edGate as any).dslExpression = this.newDslGateExpression;
    (edGate as any).dslType = cleanName;

    // Registrar los tokens utilizados en el historial de uso frecuente
    this.recordTokensFromExpression(this.newDslGateExpression);

    // 1. Guardar en Base de Datos (backend)
    this.qiskitService.saveGate(edGate).subscribe({
      next: () => {
        this.mensajeTemporal = `Generic gate '${cleanName}' saved successfully to database.`;
        setTimeout(() => this.mensajeTemporal = '', 3500);
      },
      error: (err) => {
        console.warn('Backend save notice (guardada localmente):', err);
        this.mensajeTemporal = `Generic gate '${cleanName}' saved locally.`;
        setTimeout(() => this.mensajeTemporal = '', 3500);
      }
    });

    // 2. Registrar en lista de puertas genéricas de la paleta
    const existingIdx = this.dslGenericGates.findIndex(g => g.name === cleanName);
    if (existingIdx >= 0) {
      this.dslGenericGates[existingIdx] = edGate;
    } else {
      this.dslGenericGates.push(edGate);
    }

    // 3. Asegurar que las compuertas genéricas DSL NO se agreguen a las puertas de usuario
    this.customizedGates = this.customizedGates.filter(g => g.name !== cleanName && !this.isGenericDslGate(g));

    // 4. Cerrar modal y auto-seleccionar la puerta guardada
    this.mostrarModalDsl = false;
    this.showDslInlineHelp = false;
    this.selectDslGenericGate(edGate);
  }

  // --- GESTIÓN DE COMPUERTAS GENÉRICAS DSL ---

  openDslGatesManagerModal() {
    this.dslGatesModal = true;
  }

  viewDslGateCode(gate: EdGate) {
    this.selectedGate = gate;
    this.modalCodigoGate = true;
  }

  editDslGate(gate: EdGate) {
    this.dslGatesModal = false;
    this.newDslGateName = gate.name || 'CustomGate';
    this.newDslGateDesc = gate.description || '';
    this.newDslGateCode = gate.code || '';
    const decompiled = this.dslService.decompilePythonToDsl(gate.code || '');
    this.newDslGateExpression = (gate as any).dslExpression || decompiled.expression || `${gate.name || 'CustomGate'} = `;
    this.dslCompileError = '';
    this.mostrarModalDsl = true;
    this.showDslInlineHelp = false;
  }

  openDeleteDslGateModal(gate: EdGate) {
    this.dslGateToDelete = gate;
    this.showDeleteDslGateModal = true;
  }

  confirmDeleteDslGate() {
    if (!this.dslGateToDelete) return;
    const gateName = this.dslGateToDelete.name || '';

    // 1. Quitar de dslGenericGates
    this.dslGenericGates = this.dslGenericGates.filter(g => g.name !== gateName);

    // 2. Quitar de customizedGates
    this.customizedGates = this.customizedGates.filter(g => g.name !== gateName);

    // 3. Eliminar en backend (base de datos)
    this.qiskitService.deleteFromServer(this.dslGateToDelete).subscribe({
      next: () => { },
      error: (err) => console.warn('Aviso al eliminar en backend:', err)
    });

    if (this.selectedGate?.name === gateName) {
      this.selectedGate = undefined;
    }

    this.dslGateToDelete = undefined;
    this.showDeleteDslGateModal = false;
    this.mensajeTemporal = `Generic gate '${gateName}' deleted.`;
    setTimeout(() => this.mensajeTemporal = '', 2500);
  }

  cancelDeleteDslGate() {
    this.dslGateToDelete = undefined;
    this.showDeleteDslGateModal = false;
  }

  getGateDslExpression(gate: EdGate): string {
    if ((gate as any).dslExpression) {
      return (gate as any).dslExpression;
    }
    if (gate.code) {
      const decomp = this.dslService.decompilePythonToDsl(gate.code);
      if (decomp.expression) {
        return decomp.expression;
      }
    }
    return `${gate.name || 'Gate'}(n)`;
  }

  openDslModalWithPreset(presetId: string) {
    const preset = this.dslService.presets.find(p => p.id === presetId);
    if (preset) {
      this.selectDslPreset(preset);
    }
    this.openDslModal();
  }

  onDslPresetChangeById(presetId: string) {
    const preset = this.dslService.presets.find(p => p.id === presetId);
    if (preset) {
      this.selectDslPreset(preset);
    }
  }

  get selectedPresetDescription(): string {
    const preset = this.dslService.presets.find(p => p.id === this.selectedDslPresetId);
    return preset ? preset.description : '';
  }

  selectDslPreset(preset: DslPreset) {
    this.selectedDslPresetId = preset.id;
    this.dslExpression = preset.expression;
    this.dslExpansionMode = preset.defaultMode;
    this.dslQubits = preset.qubits;
    this.compileDslPreview();
  }

  compileDslPreview() {
    this.dslError = '';
    try {
      this.dslCompiledCircuit = this.dslService.compile(
        this.dslExpression,
        this.dslExpansionMode,
        this.dslQubits
      );
    } catch (err: any) {
      this.dslError = err?.message || 'Error de sintaxis en la expresión DSL';
      this.dslCompiledCircuit = undefined;
    }
  }

  applyDslToEditor() {
    if (!this.dslCompiledCircuit) return;

    const requiredQubits = this.dslCompiledCircuit.qubits;
    if (!this.qubitsConfiguration || this.qubitsConfiguration.qubits < requiredQubits) {
      this.qubitsConfiguration = new QubitsConfiguration();
      this.qubitsConfiguration.name = `${requiredQubits}_qubits_dsl`;
      this.qubitsConfiguration.qubits = requiredQubits;
      this.qubitsConfiguration.matrix = Array.from({ length: requiredQubits }, (_, i) => i);
      this.selectedQubitsConfigurationName = this.qubitsConfiguration.name;
    }

    if (!this.circuit) {
      this.circuit = new EdCircuit();
    }

    this.dslService.populateEdCircuit(this.dslCompiledCircuit, this.circuit, this.gateRegistry);
    this.circuitName = this.dslCompiledCircuit.name;
    this.isCircuitModified = true;
    this.saveState();

    this.mensajeTemporal = `¡Circuito '${this.dslCompiledCircuit.name}' generado desde DSL (${this.dslCompiledCircuit.columns} columnas)!`;
    setTimeout(() => {
      this.mensajeTemporal = '';
    }, 3500);

    this.mostrarModalDsl = false;
  }

  copiarDslCodigo() {
    if (!this.dslCompiledCircuit) return;
    const codeToCopy = this.dslActiveTab === 'qiskit_modular'
      ? this.dslCompiledCircuit.modularQiskitCode
      : this.dslCompiledCircuit.qiskitCode;
    navigator.clipboard.writeText(codeToCopy || '').then(() => {
      this.mensajeTemporal = '¡Código Qiskit copiado al portapapeles!';
      setTimeout(() => this.mensajeTemporal = '', 2000);
    });
  }



  selectDslGenericGate(gate: EdGate) {
    this.gateMselected = false;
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

  getSafeFunctionName(name: string): string {
    const map: { [key: string]: string } = {
      'S^-1': 'getSdg',
      'S⁻¹': 'getSdg',
      'S†': 'getSdg',
      'T^-1': 'getTdg',
      'T⁻¹': 'getTdg',
      'T†': 'getTdg',
      'X^½': 'getSX',
      'X^-½': 'getSXdg',
      'Y^½': 'getSY',
      'Y^-½': 'getSYdg',
      '√X': 'getSX',
      '√X†': 'getSXdg',
      '√Y': 'getSY',
      '√Y†': 'getSYdg',
      'X^¼': 'getXQuarter',
      'X^-¼': 'getXQuarterDag',
      'Y^¼': 'getYQuarter',
      'Y^-¼': 'getYQuarterDag'
    };
    if (map[name]) return map[name];
    const sanitized = (name || '').replace(/[^a-zA-Z0-9_]/g, '_');
    return sanitized.startsWith('get') ? sanitized : ('get' + (sanitized === '0' ? 'Subcircuito_0' : sanitized));
  }

  getFallbackBasicGateCode(fnName: string): string {
    const map: { [key: string]: string } = {
      'getH': 'def getH(n = 1) : \n\tU = QuantumCircuit(n, name="H")\n\tfor i in range(n): U.h(i)\n\treturn U.to_gate()',
      'getX': 'def getX(n = 1) : \n\tU = QuantumCircuit(n, name="X")\n\tfor i in range(n): U.x(i)\n\treturn U.to_gate()',
      'getY': 'def getY(n = 1) : \n\tU = QuantumCircuit(n, name="Y")\n\tfor i in range(n): U.y(i)\n\treturn U.to_gate()',
      'getZ': 'def getZ(n = 1) : \n\tU = QuantumCircuit(n, name="Z")\n\tfor i in range(n): U.z(i)\n\treturn U.to_gate()',
      'getSwap': 'def getSwap(n = 2) : \n\tU = QuantumCircuit(n, name="Swap")\n\tfor i in range(n // 2):\n\t\tU.swap(i, n - 1 - i)\n\treturn U.to_gate()',
      'getS': 'def getS(n = 1) : \n\tU = QuantumCircuit(n, name="S")\n\tfor i in range(n): U.s(i)\n\treturn U.to_gate()',
      'getSdg': 'def getSdg(n = 1) : \n\tU = QuantumCircuit(n, name="S^-1")\n\tfor i in range(n): U.sdg(i)\n\treturn U.to_gate()',
      'getSY': 'def getSY(n = 1) : \n\tU = QuantumCircuit(n, name="Y^½")\n\tfor i in range(n): U.ry(math.pi / 2, i)\n\treturn U.to_gate()',
      'getSYdg': 'def getSYdg(n = 1) : \n\tU = QuantumCircuit(n, name="Y^-½")\n\tfor i in range(n): U.ry(-math.pi / 2, i)\n\treturn U.to_gate()',
      'getSX': 'def getSX(n = 1) : \n\tU = QuantumCircuit(n, name="X^½")\n\tfor i in range(n): U.sx(i)\n\treturn U.to_gate()',
      'getSXdg': 'def getSXdg(n = 1) : \n\tU = QuantumCircuit(n, name="X^-½")\n\tfor i in range(n): U.sxdg(i)\n\treturn U.to_gate()',
      'getT': 'def getT(n = 1) : \n\tU = QuantumCircuit(n, name="T")\n\tfor i in range(n): U.t(i)\n\treturn U.to_gate()',
      'getTdg': 'def getTdg(n = 1) : \n\tU = QuantumCircuit(n, name="T^-1")\n\tfor i in range(n): U.tdg(i)\n\treturn U.to_gate()',
      'getYQuarter': 'def getYQuarter(n = 1) : \n\tU = QuantumCircuit(n, name="Y^¼")\n\tfor i in range(n): U.ry(math.pi / 4, i)\n\treturn U.to_gate()',
      'getYQuarterDag': 'def getYQuarterDag(n = 1) : \n\tU = QuantumCircuit(n, name="Y^-¼")\n\tfor i in range(n): U.ry(-math.pi / 4, i)\n\treturn U.to_gate()',
      'getXQuarter': 'def getXQuarter(n = 1) : \n\tU = QuantumCircuit(n, name="X^¼")\n\tfor i in range(n): U.rx(math.pi / 4, i)\n\treturn U.to_gate()',
      'getXQuarterDag': 'def getXQuarterDag(n = 1) : \n\tU = QuantumCircuit(n, name="X^-¼")\n\tfor i in range(n): U.rx(-math.pi / 4, i)\n\treturn U.to_gate()',
      'getCZ': 'def getCZ(n = 2) : \n\tU = QuantumCircuit(n, name="CZ")\n\tif n == 2:\n\t\tU.cz(0, 1)\n\telse:\n\t\tcontrols = list(range(n - 1))\n\t\tU.h(n - 1)\n\t\tU.mcx(controls, n - 1)\n\t\tU.h(n - 1)\n\treturn U.to_gate()',
      'getCX': 'def getCX(n = 2) : \n\tU = QuantumCircuit(n, name="CX")\n\tif n == 2:\n\t\tU.cx(0, 1)\n\telse:\n\t\tcontrols = list(range(n - 1))\n\t\tU.mcx(controls, n - 1)\n\treturn U.to_gate()',
      'getCY': 'def getCY(n = 2) : \n\tU = QuantumCircuit(n, name="CY")\n\tif n == 2:\n\t\tU.cy(0, 1)\n\telse:\n\t\tcontrols = list(range(n - 1))\n\t\tU.sdg(n - 1)\n\t\tU.mcx(controls, n - 1)\n\t\tU.s(n - 1)\n\treturn U.to_gate()',
      'getCH': 'def getCH(n = 2) : \n\tU = QuantumCircuit(n, name="CH")\n\tif n == 2:\n\t\tU.ch(0, 1)\n\telse:\n\t\tcontrols = list(range(n - 1))\n\t\tU.ry(math.pi / 4, n - 1)\n\t\tU.mcx(controls, n - 1)\n\t\tU.ry(-math.pi / 4, n - 1)\n\treturn U.to_gate()',
      'getCCX': 'def getCCX(n = 3) : \n\tU = QuantumCircuit(n, name="CCX")\n\tif n == 3:\n\t\tU.ccx(0, 1, 2)\n\telse:\n\t\tcontrols = list(range(n - 1))\n\t\tU.mcx(controls, n - 1)\n\treturn U.to_gate()',
      'getCSwap': 'def getCSwap(n = 3) : \n\tU = QuantumCircuit(n, name="CSwap")\n\tif n == 3:\n\t\tU.cswap(0, 1, 2)\n\telse:\n\t\tcontrols = list(range(n - 2))\n\t\tU.cx(n - 1, n - 2)\n\t\tU.mcx(controls + [n - 2], n - 1)\n\t\tU.cx(n - 1, n - 2)\n\treturn U.to_gate()',
      'getRx': 'def getRx(n = 1, theta = math.pi / 2) : \n\tU = QuantumCircuit(n, name="Rx")\n\tfor i in range(n): U.rx(theta, i)\n\treturn U.to_gate()',
      'getRy': 'def getRy(n = 1, theta = math.pi / 2) : \n\tU = QuantumCircuit(n, name="Ry")\n\tfor i in range(n): U.ry(theta, i)\n\treturn U.to_gate()',
      'getRz': 'def getRz(n = 1, theta = math.pi / 2) : \n\tU = QuantumCircuit(n, name="Rz")\n\tfor i in range(n): U.rz(theta, i)\n\treturn U.to_gate()',
      'getOracle': 'def getOracle(n = 4, a = [2]) : \n\tU = QuantumCircuit(n, name="Oracle")\n\ttargets = a if isinstance(a, list) else [a]\n\ttarget = n - 1\n\tcontrols = [i for i in range(n) if i != target]\n\tfor m in targets:\n\t\tfor i in range(n):\n\t\t\tif ((m >> i) & 1) == 0: U.x(i)\n\t\tU.mcp(math.pi, controls, target)\n\t\tfor i in range(n):\n\t\t\tif ((m >> i) & 1) == 0: U.x(i)\n\treturn U.to_gate()',
      'getDiffuser': 'def getDiffuser(n = 4) : \n\tU = QuantumCircuit(n, name="Diffuser")\n\tfor i in range(n): U.h(i)\n\tfor i in range(n): U.x(i)\n\ttarget = n - 1\n\tcontrols = [i for i in range(n) if i != target]\n\tU.mcp(math.pi, controls, target)\n\tfor i in range(n): U.x(i)\n\tfor i in range(n): U.h(i)\n\treturn U.to_gate()',
      'getInitialH': 'def getInitialH(n = 4) : \n\tU = QuantumCircuit(n, name="InitialH")\n\tfor i in range(n): U.h(i)\n\treturn U.to_gate()',
      'getMCP': 'def getMCP(n = 4) : \n\tU = QuantumCircuit(n, name="MCP")\n\ttarget = n - 1\n\tcontrols = [i for i in range(n) if i != target]\n\tU.mcp(math.pi, controls, target)\n\treturn U.to_gate()',
      'getMeasure': 'def getMeasure(n = 4) : \n\tU = QuantumCircuit(n, name="Measure")\n\tfor i in range(n): U.measure(i, i)\n\treturn U.to_gate()',
      'getBinary': 'def getBinary(n = 4, m = 2) : \n\tU = QuantumCircuit(n, name="Binary")\n\tfor i in range(n):\n\t\tif ((m >> i) & 1) == 0: U.x(i)\n\treturn U.to_gate()',
      'getGrover': 'def getGrover(n = 4, a = [2], k = 2) : \n\tU = QuantumCircuit(n, name="Grover")\n\tfor i in range(n): U.h(i)\n\ttargets = a if isinstance(a, list) else [a]\n\ttarget = n - 1\n\tcontrols = [i for i in range(n) if i != target]\n\tfor _ in range(k):\n\t\tfor m in targets:\n\t\t\tfor i in range(n):\n\t\t\t\tif ((m >> i) & 1) == 0: U.x(i)\n\t\t\tU.mcp(math.pi, controls, target)\n\t\t\tfor i in range(n):\n\t\t\t\tif ((m >> i) & 1) == 0: U.x(i)\n\t\tfor i in range(n): U.h(i)\n\t\tfor i in range(n): U.x(i)\n\t\tU.mcp(math.pi, controls, target)\n\t\tfor i in range(n): U.x(i)\n\t\tfor i in range(n): U.h(i)\n\treturn U.to_gate()'
    };
    return map[fnName] || '';
  }

  get maxAvailableQubits(): number {
    if (!this.circuit || this.currentStartQubit === null) return 16;
    return this.circuit.qubits.length - this.currentStartQubit;
  }

  getParsedPlacementTargets(): number[] {
    const raw = (this.dslPlacementTargetsInput ?? '').toString().trim();
    if (!raw) return [2];
    const cleaned = raw.replace(/[\[\]]/g, '');
    const parts = cleaned.split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
    return parts.length > 0 ? parts : [2];
  }

  get dslPlacementTargetsDisplay(): string {
    const targets = this.getParsedPlacementTargets();
    return `[${targets.join(', ')}]`;
  }

  get dslPlacementTargetsCount(): number {
    return this.getParsedPlacementTargets().length;
  }

  get isPlacementOracleGate(): boolean {
    const gate = this.selectedGenericGateForPlacement;
    const type = this.selectedDslGenericType || gate?.name || '';
    if (type === 'Oracle' || gate?.name === 'Oracle') {
      return true;
    }

    if (gate) {
      // 1. Expresión DSL asociada a la puerta
      const dslExpr = ((gate as any).dslExpression || '').toString();
      if (/O\s*\(\s*n\s*,\s*\[?[a-zA-Z0-9_,\s]*\]?\s*\)/i.test(dslExpr) ||
        /o\s*\(\s*n\s*,\s*\[?[a-zA-Z0-9_,\s]*\]?\s*\)/i.test(dslExpr) ||
        /oracle/i.test(dslExpr)) {
        return true;
      }

      // 2. Código Python de la puerta
      const code = (gate.code || '').toString();
      if (code.includes('a = [') || code.includes('a=[') || code.includes('targets =') ||
        /def\s+[a-zA-Z0-9_]+\s*\([^)]*\ba\b[^)]*\)/.test(code) ||
        code.includes('getOracle')) {
        return true;
      }

      // 3. Descripción
      const desc = (gate.description || '').toString();
      if (/oracle/i.test(desc) || /O\s*\(\s*n\s*,\s*\[?a\]?\s*\)/i.test(desc)) {
        return true;
      }

      // 4. Parámetros DSL previos
      if ((gate as any).dslParams && ((gate as any).dslParams.targets !== undefined || (gate as any).dslParams.type === 'Oracle')) {
        return true;
      }
    }

    // 5. Comprobar si existe en dslGenericGates
    const dbGate = this.dslGenericGates.find(g => g.name === type);
    if (dbGate && dbGate !== gate) {
      const code = dbGate.code || '';
      if (code.includes('a = [') || code.includes('a=[') || code.includes('targets =') || /def\s+[a-zA-Z0-9_]+\s*\([^)]*\ba\b[^)]*\)/.test(code)) {
        return true;
      }
    }

    return false;
  }

  get isPlacementGroverGate(): boolean {
    const gate = this.selectedGenericGateForPlacement;
    const name = (this.selectedDslGenericType || gate?.name || '').toLowerCase();

    // Si es un Oráculo o un Difusor independiente, NO es el algoritmo de Grover completo
    if (name.includes('oracle') || name.includes('orac') || name.includes('diffuser') || name.includes('difus')) {
      return false;
    }

    if (gate) {
      const dslExpr = ((gate as any).dslExpression || '').toString().toLowerCase();
      // Si la expresión DSL es únicamente un oráculo O(n, [a]) o un difusor D(n), no es Grover
      if (/^\s*([a-zA-Z0-9_]+\s*=\s*)?o\s*\(\s*n\s*,\s*\[?[a-zA-Z0-9_,\s]*\]?\s*\)\s*$/i.test(dslExpr) ||
          /^\s*([a-zA-Z0-9_]+\s*=\s*)?d\s*\(\s*n\s*\)\s*$/i.test(dslExpr)) {
        return false;
      }
      // Es el algoritmo de Grover si la expresión contiene tanto el oráculo como el difusor: O(...) y D(...)
      if (dslExpr.includes('o(') && dslExpr.includes('d(')) {
        return true;
      }
      // O si el nombre es Grover / Grover_Algorithm y contiene repetición
      if ((name === 'grover' || name === 'grover_algorithm') && (dslExpr.includes('{k}') || /\[.*\]\s*\{/.test(dslExpr))) {
        return true;
      }
      const code = ((gate as any).code || '').toString();
      if ((name === 'grover' || name === 'grover_algorithm') && (/range\s*\(\s*k\s*\)/.test(code) || /def\s+[a-zA-Z0-9_]+\s*\([^)]*\bk\b[^)]*\)/.test(code))) {
        return true;
      }
    } else if (name === 'grover' || name === 'grover_algorithm') {
      return true;
    }
    return false;
  }

  get isPlacementRepeatGate(): boolean {
    const gate = this.selectedGenericGateForPlacement;
    const name = (this.selectedDslGenericType || gate?.name || '').toLowerCase();

    // Si es un Oráculo o Difusor independiente sin bloque explícito de repetición, NO tiene iteraciones k
    if (name.includes('oracle') || name.includes('orac') || name.includes('diffuser') || name.includes('difus')) {
      const dslExpr = ((gate as any)?.dslExpression || '').toString();
      if (/\[.*\]\s*\{\s*(\d+|[a-zA-Z_]+)\s*\}/.test(dslExpr) || /\{\s*k\s*\}/i.test(dslExpr)) {
        return true;
      }
      return false;
    }

    if (this.isPlacementGroverGate) {
      return true;
    }

    if (gate) {
      const dslExpr = ((gate as any).dslExpression || '').toString();
      if (/\[.*\]\s*\{\s*(\d+|[a-zA-Z_]+)\s*\}/.test(dslExpr) || /\{\s*k\s*\}/i.test(dslExpr)) {
        return true;
      }
      const code = ((gate as any).code || '').toString();
      if (/def\s+[a-zA-Z0-9_]+\s*\([^)]*\b(k|iterations)\b[^)]*\)/.test(code) ||
          /for\s+_\s+in\s+range\s*\(\s*(k|iterations)\s*\):/.test(code) ||
          /range\s*\(\s*k\s*\)/.test(code)) {
        return true;
      }
      if ((gate as any).dslParams && ((gate as any).dslParams.iterations !== undefined || (gate as any).dslParams.k !== undefined)) {
        return true;
      }
    }

    const dbGate = this.dslGenericGates.find(g => (g.name || '').toLowerCase() === name);
    if (dbGate && dbGate !== gate) {
      const code = dbGate.code || '';
      if (/def\s+[a-zA-Z0-9_]+\s*\([^)]*\b(k|iterations)\b[^)]*\)/.test(code) || /range\s*\(\s*k\s*\)/.test(code)) {
        return true;
      }
    }

    return false;
  }

  get isPlacementQubitsGate(): boolean {
    const gate = this.selectedGenericGateForPlacement;
    if (!gate) return false;
    if ((gate as any).isBasicGate) return true;

    const dslExpr = ((gate as any).dslExpression || '').toString().trim();
    if (dslExpr) {
      const hasVariableN = /\b(h|x|d|diffuser|o|oracle|binary|mcp|mcz|m|measure)\s*\(\s*n\s*[,)]/i.test(dslExpr) ||
                           /\b(h|x|d)\s*\(\s*n\s*\)/i.test(dslExpr);
      if (hasVariableN) return true;

      const hasFixedNumbers = /\b(h|x|d|diffuser|o|oracle|binary|mcp|mcz|m|measure)\s*\(\s*\d+\s*[,)]/i.test(dslExpr) ||
                              /\b(h|x|d)\s*\(\s*\d+\s*\)/i.test(dslExpr);
      if (hasFixedNumbers) return false;
    }

    const type = (this.selectedDslGenericType || gate.name || '').toLowerCase();
    if (type === 'oracle' || type === 'diffuser' || type === 'initialh' || type === 'mcp' || type === 'measure') {
      return true;
    }

    const code = (gate.code || '').toString();
    if (/def\s+[a-zA-Z0-9_]+\s*\([^)]*\bn\s*=/i.test(code) || /def\s+[a-zA-Z0-9_]+\s*\([^)]*\bn\s*[,)]/i.test(code)) {
      if (dslExpr && !/\bn\b/i.test(dslExpr)) {
        return false;
      }
      return true;
    }

    return false;
  }

  get isPlacementMcpGate(): boolean {
    const gate = this.selectedGenericGateForPlacement;
    const type = (this.selectedDslGenericType || gate?.name || '').toLowerCase();
    const dslExpr = (((gate as any)?.dslExpression || '') as string).toLowerCase().trim();
    if (type.includes('grover') || type.includes('diffuser') || type.includes('oracle')) {
      return false;
    }
    if (type === 'mcp' || dslExpr.startsWith('mcp(') || (dslExpr.includes('mcp(') && !dslExpr.includes('o(') && !dslExpr.includes('d('))) {
      return true;
    }
    return false;
  }

  get isPlacementMeasureGate(): boolean {
    const gate = this.selectedGenericGateForPlacement;
    const type = (this.selectedDslGenericType || gate?.name || '').toLowerCase();
    const dslExpr = (((gate as any)?.dslExpression || '') as string).toLowerCase().trim();
    if (type.includes('grover') || type.includes('diffuser') || type.includes('oracle')) {
      return false;
    }
    if (type === 'measure' || dslExpr.startsWith('m(') || (dslExpr.includes('m(') && !dslExpr.includes('o(') && !dslExpr.includes('d('))) {
      return true;
    }
    return false;
  }

  get isPlacementSubValuesGate(): boolean {
    const type = (this.selectedDslGenericType || this.selectedGenericGateForPlacement?.name || '');
    return (type === '0' || type === 'Sub_0') && !this.isPlacementGroverGate;
  }

  get optimalGroverIterations(): number {
    const n = Math.max(1, Math.min(20, Number(this.dslPlacementQubits) || 4));
    const m = Math.max(1, this.dslPlacementTargetsCount);
    const totalStates = Math.pow(2, n);
    if (totalStates <= m) return 1;
    return Math.max(1, Math.round((Math.PI / 4) * Math.sqrt(totalStates / m)));
  }

  get minPlacementQubits(): number {
    const gate = this.selectedGenericGateForPlacement;
    if (!gate) return 1;
    if (gate.qubits && gate.qubits > 1) {
      return gate.qubits;
    }
    const name = (gate.name || (gate as any).dslType || '').toLowerCase();
    if (name === 'swap' || name === 'cx' || name === 'cy' || name === 'cz' || name === 'ch') {
      return 2;
    }
    if (name === 'ccx' || name === 'cswap') {
      return 3;
    }
    return 1;
  }

  onPlacementParamsChange(): void {
    const minQ = this.minPlacementQubits;
    if (this.dslPlacementQubits !== null && this.dslPlacementQubits !== undefined) {
      if (Number(this.dslPlacementQubits) < minQ) {
        this.dslPlacementQubits = minQ;
      }
    }
    const n = Math.max(minQ, Number(this.dslPlacementQubits) || minQ);
    if (this.isPlacementGroverGate) {
      this.dslPlacementIterations = this.optimalGroverIterations;
    }
    if (this.isPlacementMcpGate) {
      if (this.dslPlacementTarget >= n || this.dslPlacementTarget === undefined || this.dslPlacementTarget === null) {
        this.dslPlacementTarget = Math.max(0, n - 1);
      }
    }
  }

  applyOptimalIterations(): void {
    this.dslPlacementIterations = this.optimalGroverIterations;
  }

  openDslGatePlacementModal(gate: EdGate) {
    this.selectedGenericGateForPlacement = gate;
    this.selectedDslGenericType = (gate as any).dslType || gate.name || 'Oracle';

    // Determinar cúbits por defecto de forma coherente con la compuerta
    let defaultQubits = 4;
    if (gate.qubits && gate.qubits > 0 && gate.qubits <= 32) {
      defaultQubits = gate.qubits;
    } else if (gate.code) {
      const nMatch = gate.code.match(/def\s+[a-zA-Z0-9_]+\s*\(\s*n\s*=\s*(\d+)/);
      if (nMatch && nMatch[1]) {
        defaultQubits = parseInt(nMatch[1], 10) || 4;
      }
    }
    this.dslPlacementQubits = defaultQubits;
    this.dslPlacementValue = 2;

    const existingTargets = (gate as any)?.dslParams?.targets ?? (gate as any)?.dslParams?.value;
    if (existingTargets !== undefined && existingTargets !== null) {
      if (Array.isArray(existingTargets)) {
        this.dslPlacementTargetsInput = `[${existingTargets.join(', ')}]`;
      } else {
        this.dslPlacementTargetsInput = `[${existingTargets}]`;
      }
    } else if (this.isPlacementGroverGate) {
      // Para Grover, el caso de referencia estándar es 2 estados diana (g_4_2_7)
      this.dslPlacementTargetsInput = '[2, 7]';
    } else if (gate.code && /a\s*=\s*(\[?[0-9,\s]+\]?)/.test(gate.code)) {
      const match = gate.code.match(/a\s*=\s*(\[?[0-9,\s]+\]?)/);
      if (match && match[1]) {
        const val = match[1].trim();
        this.dslPlacementTargetsInput = val.startsWith('[') ? val : `[${val}]`;
      } else {
        this.dslPlacementTargetsInput = '[2]';
      }
    } else {
      this.dslPlacementTargetsInput = '[2]';
    }

    this.dslPlacementAlpha = 'pi';
    this.dslPlacementTarget = Math.max(0, this.dslPlacementQubits - 1);
    this.dslPlacementOrder = '+';

    const existingIter = (gate as any)?.dslParams?.iterations ?? (gate as any)?.dslParams?.k;
    if (existingIter !== undefined && existingIter !== null) {
      this.dslPlacementIterations = Number(existingIter) || 2;
    } else if (this.isPlacementGroverGate) {
      this.dslPlacementIterations = this.optimalGroverIterations;
    } else {
      this.dslPlacementIterations = 2;
    }
    this.dslPlacementSubValues = '2, 7';

    // Por defecto, sale de forma genérica con el nombre que tenga en el editor
    this.dslPlacementName = this.selectedDslGenericType;
    this.saveAsTemporalGate = false;
    this.temporalGateName = this.dslPlacementName;
    this.showDslPlacementModal = true;
  }

  updateDslPlacementName() {
    if (!this.dslPlacementName) {
      this.dslPlacementName = this.selectedDslGenericType;
    }
  }

  confirmDslGatePlacement() {
    if (this.currentStartQubit === null || this.currentColumn === null || !this.circuit) return;

    const mainQubit = this.currentStartQubit;
    const col = this.currentColumn;
    const minQ = this.minPlacementQubits;
    const n = Math.max(minQ, Number(this.dslPlacementQubits) || minQ);

    const isOracle = this.isPlacementOracleGate;
    const parsedTargets = isOracle ? this.getParsedPlacementTargets() : [this.dslPlacementValue];
    const gateValue = isOracle ? parsedTargets : this.dslPlacementValue;
    let gateName = this.dslPlacementName || this.selectedDslGenericType;
    if (this.saveAsTemporalGate && this.temporalGateName && this.temporalGateName.trim()) {
      gateName = this.temporalGateName.trim();
    }

    const activeSpecifiedFields: string[] = ['name'];
    if (this.isPlacementQubitsGate) activeSpecifiedFields.push('qubits');
    if (this.isPlacementOracleGate) activeSpecifiedFields.push('targets');
    if (this.isPlacementRepeatGate) activeSpecifiedFields.push('iterations');
    if (this.isPlacementMcpGate) {
      activeSpecifiedFields.push('phase');
      activeSpecifiedFields.push('targetQubit');
    }
    if (this.isPlacementMeasureGate) activeSpecifiedFields.push('order');
    if (this.isPlacementSubValuesGate) activeSpecifiedFields.push('subValues');

    let targetQubit = Number(this.dslPlacementTarget);
    if (isNaN(targetQubit) || targetQubit < 0 || targetQubit >= n) {
      targetQubit = Math.max(0, n - 1);
    }
    this.dslPlacementTarget = targetQubit;

    const dslParams = {
      type: this.selectedDslGenericType,
      value: gateValue,
      targets: parsedTargets,
      target: targetQubit,
      order: this.dslPlacementOrder,
      phase: this.dslPlacementAlpha,
      iterations: this.isPlacementRepeatGate ? (Number(this.dslPlacementIterations) || 2) : undefined,
      k: this.isPlacementRepeatGate ? (Number(this.dslPlacementIterations) || 2) : undefined,
      specifiedFields: activeSpecifiedFields
    };

    const gateCode = this.generateDslGateCode(this.selectedDslGenericType, n, gateName, dslParams);

    // Configurar la puerta genérica seleccionada con n cúbits y sus parámetros
    const configuredGate = new EdGate(gateName, n);
    configuredGate.code = gateCode;
    configuredGate.description = `${this.selectedDslGenericType} (${n} qubits)`;
    (configuredGate as any).isDslGeneric = true;
    (configuredGate as any).isGeneric = true;
    (configuredGate as any).dslType = this.selectedDslGenericType;
    (configuredGate as any).dslParams = dslParams;
    (configuredGate as any).specifiedFields = activeSpecifiedFields;

    if (this.saveAsTemporalGate) {
      (configuredGate as any).isTemporal = true;
      this.saveTemporalGate(configuredGate);
      this.saveAsTemporalGate = false;
      this.temporalGateName = '';
    }

    this.selectedGate = configuredGate;

    // Cerrar el modal de configuración de la compuerta genérica
    this.showDslPlacementModal = false;

    // Si el circuito no tiene suficientes cúbits, ampliarlo
    const minRequired = Math.max(this.circuit.qubits.length, n, mainQubit + n);
    if (minRequired > this.circuit.qubits.length) {
      if (this.qubitsConfiguration) {
        this.qubitsConfiguration.qubits = minRequired;
        this.qubitsConfiguration.matrix = Array.from({ length: minRequired }, (_, i) => i);
      }
      this.circuit.resizeTo(minRequired);
    }

    if (n === 1) {
      // 1 solo cúbit: colocar directamente
      this.placeGate(mainQubit, col);
      this.currentStartQubit = null;
      this.currentColumn = null;
      return;
    }

    // Más de 1 cúbit: abrir el modal de Qubit placement ("Consecutive" o "Specify qubits")
    this.pendingColumn = col;
    this.showPlacementChoiceModal = true;
  }

  cancelDslPlacement() {
    this.showDslPlacementModal = false;
  }

  generateDslGateCode(type: string, n: number, gateName: string, params?: any): string {
    const rawName = (gateName || type).replace(/[^a-zA-Z0-9_]/g, '_');
    const fnName = this.getSafeFunctionName(gateName || type);
    const rawTargets = params?.targets ?? params?.value ?? this.getParsedPlacementTargets();
    let targetsArr: number[] = [2];
    if (Array.isArray(rawTargets)) {
      targetsArr = rawTargets;
    } else if (rawTargets !== undefined && rawTargets !== null) {
      const s = rawTargets.toString().replace(/[\[\]]/g, '');
      const parsed = s.split(',').map((x: string) => parseInt(x.trim(), 10)).filter((x: number) => !isNaN(x));
      if (parsed.length > 0) targetsArr = parsed;
    }
    const targetsStr = `[${targetsArr.join(', ')}]`;

    const baseGate = this.basicGates?.find(g => g.name === type || g.name === gateName)
      || this.dslGenericGates.find(g => g.name === type || g.name === gateName || (type === '0' && (g.name === '0' || g.name === 'Subcircuito_0')))
      || this.temporalGates?.find(g => g.name === type || g.name === gateName)
      || this.customizedGates.find(g => g.name === type || g.name === gateName)
      || this.circuit?.qubits.flatMap(q => q.gates).find(g => g && (g.name === type || g.name === gateName))
      || this.selectedGenericGateForPlacement;
    if (baseGate && baseGate.code && baseGate.code.trim()) {
      let code = this.sanitizePythonGateDef(baseGate.code);
      const existingFn = this.extractFunctionName(code);
      if (existingFn && existingFn !== fnName && !fnName.includes(existingFn)) {
        code = code.replace(new RegExp(`def\\s+${existingFn}\\b`), `def ${fnName}`);
      }
      code = code.replace(/def\s+([A-Za-z0-9_]+)\s*\(\s*n\s*=\s*\d+/g, `def $1(n = ${n}`);
      if (code.includes('a =') || code.includes('a=')) {
        code = code.replace(/a\s*=\s*\[?[0-9,\s]*\]?/g, `a = ${targetsStr}`);
      } else if (code.includes('m =')) {
        if (type === 'Oracle' || gateName === 'Oracle' || this.isPlacementOracleGate) {
          code = code.replace(/m\s*=\s*\d+/g, `a = ${targetsStr}`);
          code = code.replace(/def\s+([A-Za-z0-9_]+)\s*\(\s*n\s*=\s*\d+\s*,\s*m\s*=\s*\d+\s*\)/g, `def $1(n = ${n}, a = ${targetsStr})`);
        } else {
          const m = params?.value ?? this.dslPlacementValue ?? 2;
          code = code.replace(/m\s*=\s*\d+/g, `m = ${m}`);
        }
      }
      const kVal = params?.iterations ?? params?.k ?? this.dslPlacementIterations ?? 2;
      if (code.includes('k =') || code.includes('k=')) {
        code = code.replace(/k\s*=\s*\d+/g, `k = ${kVal}`);
      }
      code = code.replace(/for\s+_\s+in\s+range\(\s*\d+\s*\):/g, `for _ in range(${kVal}):`);

      if ((type === 'MCP' || gateName === 'MCP' || this.isPlacementMcpGate) && params?.target !== undefined) {
        code = code.replace(/target\s*=\s*[^\\n]+/g, `target = ${params.target}`);
      }
      if ((type === 'MCP' || gateName === 'MCP' || this.isPlacementMcpGate) && params?.phase !== undefined) {
        code = code.replace(/U\.mcp\(\s*[^,]+\s*,/g, `U.mcp(${params.phase}, `);
      }

      return code;
    }

    if (type === 'MCP' || gateName === 'MCP' || this.isPlacementMcpGate) {
      const targetVal = params?.target ?? this.dslPlacementTarget ?? (n - 1);
      const phaseVal = params?.phase ?? this.dslPlacementAlpha ?? 'pi';
      return `def ${fnName}(n = ${n}) : \n\tU = QuantumCircuit(n, name="${rawName}")\n\ttarget = ${targetVal}\n\tcontrols = [i for i in range(n) if i != target]\n\tU.mcp(${phaseVal}, controls, target)\n\treturn U.to_gate()\n`;
    }

    if (type === 'Grover' || gateName === 'Grover' || this.isPlacementGroverGate) {
      const kVal = params?.iterations ?? params?.k ?? this.dslPlacementIterations ?? 2;
      return `def ${fnName}(n = ${n}, a = ${targetsStr}, k = ${kVal}) : \n\tU = QuantumCircuit(n, name="${rawName}")\n\tfor i in range(n): U.h(i)\n\ttargets = a if isinstance(a, list) else [a]\n\ttarget = n - 1\n\tcontrols = [i for i in range(n) if i != target]\n\tfor _ in range(k):\n\t\tfor m in targets:\n\t\t\tfor i in range(n):\n\t\t\t\tif ((m >> i) & 1) == 0: U.x(i)\n\t\t\tU.mcp(pi, controls, target)\n\t\t\tfor i in range(n):\n\t\t\t\tif ((m >> i) & 1) == 0: U.x(i)\n\t\tfor i in range(n): U.h(i)\n\t\tfor i in range(n): U.x(i)\n\t\tU.mcp(pi, controls, target)\n\t\tfor i in range(n): U.x(i)\n\t\tfor i in range(n): U.h(i)\n\treturn U.to_gate()\n`;
    }

    if (type === 'Oracle' || gateName === 'Oracle' || this.isPlacementOracleGate) {
      return `def ${fnName}(n = ${n}, a = ${targetsStr}) : \n\tU = QuantumCircuit(n, name="${rawName}")\n\ttargets = a if isinstance(a, list) else [a]\n\ttarget = n - 1\n\tcontrols = [i for i in range(n) if i != target]\n\tfor m in targets:\n\t\tfor i in range(n):\n\t\t\tif ((m >> i) & 1) == 0: U.x(i)\n\t\tU.mcp(pi, controls, target)\n\t\tfor i in range(n):\n\t\t\tif ((m >> i) & 1) == 0: U.x(i)\n\treturn U.to_gate()\n`;
    }

    return `def ${fnName}(n = ${n}) : \n\tU = QuantumCircuit(n, name="${rawName}")\n\treturn U.to_gate()\n`;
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
    this.gateMselected = false;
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
      const dslType = (gate as any).dslType || gate.name;
      const n = gate.qubits || 1;
      const params = (gate as any).dslParams || {};
      gate.code = this.generateDslGateCode(dslType, n, gate.name || dslType, params);
    }
    this.selectedGate = gate;
    this.modalCodigoGate = true;
    this.copiarCodigoGate();
  }

  openEditTemporalGateModal(gate: EdGate) {
    this.editingTemporalGate = gate;
    this.editingTemporalGateName = gate.name || '';
    this.editingTemporalGateQubits = gate.qubits || 1;
    const p = (gate as any).dslParams || {};
    const targets = p.targets ?? p.value;
    if (Array.isArray(targets)) {
      this.editingTemporalGateTargets = `[${targets.join(', ')}]`;
    } else if (targets !== undefined && targets !== null) {
      this.editingTemporalGateTargets = String(targets);
    } else {
      this.editingTemporalGateTargets = '';
    }
    this.editingTemporalGateIterations = p.iterations ?? p.k ?? 2;
    this.editingTemporalGatePhase = p.phase || 'pi';
    this.editingTemporalGateTargetQubit = p.target !== undefined ? p.target : Math.max(0, (gate.qubits || 1) - 1);
    this.editingTemporalGateOrder = p.order || '+';
    this.editingTemporalGateSubValues = p.subValues || '2, 7';

    // Asegurar que specifiedFields esté inicializado
    if (!(gate as any).specifiedFields && (gate as any).dslParams?.specifiedFields) {
      (gate as any).specifiedFields = [...(gate as any).dslParams.specifiedFields];
    } else if (!(gate as any).specifiedFields) {
      const fields: string[] = ['name'];
      if (this.canEditTemporalField('qubits')) fields.push('qubits');
      if (this.canEditTemporalField('targets')) fields.push('targets');
      if (this.canEditTemporalField('iterations')) fields.push('iterations');
      if (this.canEditTemporalField('phase')) { fields.push('phase'); fields.push('targetQubit'); }
      if (this.canEditTemporalField('order')) fields.push('order');
      if (this.canEditTemporalField('subValues')) fields.push('subValues');
      (gate as any).specifiedFields = fields;
    }

    this.onEditingTemporalGateParamChange();
    this.showEditTemporalGateModal = true;
  }

  onEditingTemporalGateParamChange() {
    if (!this.editingTemporalGate) return;
    const n = this.canEditTemporalField('qubits')
      ? Math.max(1, Number(this.editingTemporalGateQubits) || 1)
      : (this.editingTemporalGate.qubits || 1);
    const name = (this.editingTemporalGateName || this.editingTemporalGate.name || 'Gate').trim();
    const dslType = (this.editingTemporalGate as any).dslType || this.editingTemporalGate.name;

    let parsedTargets: any = undefined;
    if (this.editingTemporalGateTargets && this.editingTemporalGateTargets.trim()) {
      const raw = this.editingTemporalGateTargets.replace(/[\[\]]/g, '');
      const arr = raw.split(',').map((s: string) => parseInt(s.trim(), 10)).filter((x: number) => !isNaN(x));
      if (arr.length > 0) parsedTargets = arr;
    }

    const params = {
      ...((this.editingTemporalGate as any).dslParams || {}),
      targets: parsedTargets,
      value: parsedTargets ? parsedTargets : (this.editingTemporalGate as any).dslParams?.value,
      iterations: Number(this.editingTemporalGateIterations) || 2,
      k: Number(this.editingTemporalGateIterations) || 2,
      phase: this.editingTemporalGatePhase,
      target: Number(this.editingTemporalGateTargetQubit) || (n - 1),
      order: this.editingTemporalGateOrder,
      subValues: this.editingTemporalGateSubValues
    };

    this.editingTemporalGatePreviewCode = this.generateDslGateCode(dslType, n, name, params);
  }

  saveEditedTemporalGate() {
    if (!this.editingTemporalGate) return;
    const newName = (this.editingTemporalGateName || this.editingTemporalGate.name || '').trim();
    if (!newName) {
      alert('Please enter a gate name.');
      return;
    }
    const n = this.canEditTemporalField('qubits')
      ? Math.max(1, Number(this.editingTemporalGateQubits) || 1)
      : (this.editingTemporalGate.qubits || 1);
    const oldName = this.editingTemporalGate.name;

    let parsedTargets: number[] | undefined;
    if (this.editingTemporalGateTargets && this.editingTemporalGateTargets.trim()) {
      const raw = this.editingTemporalGateTargets.replace(/[\[\]]/g, '');
      parsedTargets = raw.split(',').map((s: string) => parseInt(s.trim(), 10)).filter((x: number) => !isNaN(x));
      if (parsedTargets.length === 0) parsedTargets = undefined;
    }

    const activeFields = (this.editingTemporalGate as any).specifiedFields || ['name'];

    const updatedParams = {
      ...((this.editingTemporalGate as any).dslParams || {}),
      targets: parsedTargets,
      value: parsedTargets ? parsedTargets : (this.editingTemporalGate as any).dslParams?.value,
      iterations: Number(this.editingTemporalGateIterations) || 2,
      k: Number(this.editingTemporalGateIterations) || 2,
      phase: this.editingTemporalGatePhase,
      target: Number(this.editingTemporalGateTargetQubit) || (n - 1),
      order: this.editingTemporalGateOrder,
      subValues: this.editingTemporalGateSubValues,
      specifiedFields: activeFields
    };

    const dslType = (this.editingTemporalGate as any).dslType || this.editingTemporalGate.name;
    const newCode = this.generateDslGateCode(dslType, n, newName, updatedParams);

    this.editingTemporalGate.name = newName;
    this.editingTemporalGate.qubits = n;
    this.editingTemporalGate.code = newCode;
    this.editingTemporalGate.description = `Temporal gate: ${dslType} (${n} qubits)`;
    (this.editingTemporalGate as any).dslParams = updatedParams;
    (this.editingTemporalGate as any).dslType = dslType;
    (this.editingTemporalGate as any).isTemporal = true;
    (this.editingTemporalGate as any).isGeneric = true;
    (this.editingTemporalGate as any).isDslGeneric = true;
    (this.editingTemporalGate as any).specifiedFields = activeFields;

    if (this.circuit) {
      for (const q of this.circuit.qubits) {
        for (const g of q.gates) {
          if (g && (g.name === oldName || g.name === newName)) {
            g.name = newName;
            g.code = newCode;
            (g as any).dslParams = updatedParams;
            (g as any).specifiedFields = activeFields;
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

  canEditTemporalField(field: string): boolean {
    if (!this.editingTemporalGate) return false;

    // 1. Si la compuerta guardó qué campos fueron especificados al configurarla:
    const specified = (this.editingTemporalGate as any).specifiedFields ||
                      (this.editingTemporalGate as any).dslParams?.specifiedFields;
    if (Array.isArray(specified) && specified.length > 0) {
      return specified.includes(field);
    }

    // 2. Fallback inteligente para compuertas guardadas previamente sin specifiedFields explícito:
    if (field === 'name') return true;

    const p = (this.editingTemporalGate as any).dslParams || {};
    const type = ((this.editingTemporalGate as any).dslType || this.editingTemporalGate.name || '').toLowerCase();
    const dslExpr = (((this.editingTemporalGate as any).dslExpression || '') as string).toLowerCase().trim();

    if (field === 'targets') {
      return p.targets !== undefined || p.value !== undefined || this.isEditingTemporalOracleGate();
    }
    if (field === 'iterations') {
      return p.iterations !== undefined || p.k !== undefined || this.isEditingTemporalRepeatGate();
    }
    if (field === 'phase' || field === 'targetQubit') {
      return (type === 'mcp' || dslExpr.startsWith('mcp(')) && !type.includes('grover') && !type.includes('diffuser');
    }
    if (field === 'order') {
      return (type === 'measure' || dslExpr.startsWith('m(')) && !type.includes('grover');
    }
    if (field === 'subValues') {
      return (type === '0' || type === 'sub_0') && !type.includes('grover');
    }
    if (field === 'qubits') {
      if (dslExpr && !/\bn\b/i.test(dslExpr)) return false;
      if (p.targets !== undefined || p.iterations !== undefined) {
        if (!dslExpr.includes('(n') && !dslExpr.includes('n,')) {
          return false;
        }
      }
      return true;
    }

    return false;
  }

  getTemporalGateSpecs(gate: EdGate): string {
    const p = (gate as any).dslParams || {};
    const type = (gate as any).dslType || gate.name;
    const parts: string[] = [`Type: ${type}`];
    const specified = (gate as any).specifiedFields || p.specifiedFields;
    if (!specified || specified.includes('qubits')) {
      parts.push(`n: ${gate.qubits}`);
    }
    const targets = p.targets ?? p.value;
    if (targets !== undefined && targets !== null && (!specified || specified.includes('targets'))) {
      parts.push(`a: ${Array.isArray(targets) ? `[${targets.join(', ')}]` : targets}`);
    }
    if ((p.iterations !== undefined || p.k !== undefined) && (!specified || specified.includes('iterations'))) {
      parts.push(`k: ${p.iterations ?? p.k}`);
    }
    if (p.phase && (!specified || specified.includes('phase'))) {
      parts.push(`phase: ${p.phase}`);
    }
    return parts.join(' | ');
  }

  isEditingTemporalOracleGate(): boolean {
    if (!this.editingTemporalGate) return false;
    const type = ((this.editingTemporalGate as any).dslType || this.editingTemporalGate.name || '').toLowerCase();
    const code = (this.editingTemporalGate.code || '').toLowerCase();
    const p = (this.editingTemporalGate as any).dslParams || {};
    return type.includes('oracle') || type.includes('grover') || p.targets !== undefined || p.value !== undefined || code.includes('a =') || code.includes('m =') || code.includes('targets');
  }

  isEditingTemporalRepeatGate(): boolean {
    if (!this.editingTemporalGate) return false;
    const type = ((this.editingTemporalGate as any).dslType || this.editingTemporalGate.name || '').toLowerCase();
    const code = (this.editingTemporalGate.code || '').toLowerCase();
    const p = (this.editingTemporalGate as any).dslParams || {};
    return type.includes('grover') || p.iterations !== undefined || p.k !== undefined || code.includes('k =') || code.includes('range(k)');
  }

  isEditingTemporalMcpGate(): boolean {
    if (!this.editingTemporalGate) return false;
    const type = ((this.editingTemporalGate as any).dslType || this.editingTemporalGate.name || '').toLowerCase();
    const dslExpr = (((this.editingTemporalGate as any).dslExpression || '') as string).toLowerCase().trim();
    if (type.includes('grover') || type.includes('diffuser') || type.includes('oracle')) {
      return false;
    }
    return type === 'mcp' || dslExpr.startsWith('mcp(') || (dslExpr.includes('mcp(') && !dslExpr.includes('o(') && !dslExpr.includes('d('));
  }

  isEditingTemporalMeasureGate(): boolean {
    if (!this.editingTemporalGate) return false;
    const type = ((this.editingTemporalGate as any).dslType || this.editingTemporalGate.name || '').toLowerCase();
    const dslExpr = (((this.editingTemporalGate as any).dslExpression || '') as string).toLowerCase().trim();
    if (type.includes('grover') || type.includes('diffuser') || type.includes('oracle')) {
      return false;
    }
    return type === 'measure' || dslExpr.startsWith('m(') || (dslExpr.includes('m(') && !dslExpr.includes('o(') && !dslExpr.includes('d('));
  }
}
