export class EdCircuit {
    name : string = "";
    qubits: EdQubit[] = [];
    columns: number = 5;

    constructor() { }

    resizeTo(qubits: number) {
        if (qubits < this.qubits.length) {
            this.qubits = this.qubits.slice(0, qubits);
        } else {
            for (let i = this.qubits.length; i < qubits; i++) {
                this.qubits.push(new EdQubit());
                for (let j = 0; j < this.columns; j++) {
                    const gate = new EdGate('I', 1);
                    gate.columnIndex = j;
                    this.qubits[i].add(gate);
                }
            }
        }
    }  

    addColumn() {
        this.columns++;
        for (let i = 0; i < this.qubits.length; i++) {
            const gate = new EdGate('I', 1);
            gate.columnIndex = this.columns - 1;
            this.qubits[i].add(gate);
        }
    }

    removeColumn() {
        this.columns--;
        for (let i = 0; i < this.qubits.length; i++) {
            this.qubits[i].removeGate(this.columns);
        }
    }

}

export class EdQubit {
    gates : EdGate[] = []

    add(gate: EdGate) {
        if (!this.gates.includes(gate))
            this.gates.push(gate)

        this.gates.sort((a, b) => a.columnIndex! - b.columnIndex!)
    }

    /*setGate(column: number, gate: EdGate) {
        let index = this.gates.findIndex(gate => gate.columnIndex === column)
        if (index === -1) {
            gate.columnIndex = column
            this.gates.push(gate)
        } else {
            this.gates[index] = gate
        }
        this.gates.sort((a, b) => a.columnIndex! - b.columnIndex!)
    }*/

    removeGate(column: number) {
        this.gates = this.gates.slice().filter(gate => gate.columnIndex !== column);
    }
}

export class EdGate {
    name?: string;
    qubits: number = 1;
    columnIndex? : number;
    code: string = ''; 
    description: string = ''; 
    targetQubits?: number[];
    parentQubit?: number;
    isDslGeneric?: boolean;
    isGeneric?: boolean;
    isTemporal?: boolean;
    isBasicGate?: boolean;
    type?: string;
    dslType?: string;
    dslExpression?: string;
    createdBy?: string;
    dslParams?: any;
    specifiedFields?: string[];

    constructor(name: string, qubits: number) {
        if (!name) 
            name = "XX"
        this.name = name;
        const safeFn = name.trim().replace(/[^A-Za-z0-9_]/g, '_') || 'gate';
        this.code = "def " + (/^\d/.test(safeFn) ? 'get_' + safeFn : safeFn) + "() : \n"
            + "\tU = QuantumCircuit(" + qubits + ")\n" +
            "\t# Add code here\n" + 
            "\treturn U.to_gate()\n";
        this.qubits = qubits;
    }


    copy(): EdGate {
        const gateCopy = new EdGate(this.name!, this.qubits);

        gateCopy.code = this.code;
        gateCopy.description = this.description;
        gateCopy.columnIndex = this.columnIndex;
        gateCopy.targetQubits = this.targetQubits ? [...this.targetQubits] : undefined;
        gateCopy.parentQubit = this.parentQubit;
        gateCopy.isDslGeneric = this.isDslGeneric;
        gateCopy.isGeneric = this.isGeneric;
        gateCopy.isTemporal = this.isTemporal;
        gateCopy.isBasicGate = this.isBasicGate;
        gateCopy.type = this.type;
        gateCopy.createdBy = this.createdBy;
        gateCopy.dslType = this.dslType;
        gateCopy.dslExpression = this.dslExpression;
        gateCopy.dslParams = this.dslParams ? JSON.parse(JSON.stringify(this.dslParams)) : undefined;
        gateCopy.specifiedFields = this.specifiedFields ? [...this.specifiedFields] : undefined;

        return gateCopy;
    }
}