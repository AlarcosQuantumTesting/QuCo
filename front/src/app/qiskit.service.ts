import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../environments/environment';
import { QiskitCode } from './grover/QiskitCode';
import { EdGate } from './circuit-editor/EdCircuit';

@Injectable({
  providedIn: 'root'
})
export class QiskitService {
  constructor(private client: HttpClient) { }

  saveGate(gate: EdGate) {
    const code = new QiskitCode();
    code.name = gate.name!;
    code.lines = (gate.code || '').split('\n');
    code.description = gate.description || '';
    code.qubits = gate.qubits || 1;
    code.isFunction = (gate as any).isFunction ?? ((gate.code || '').includes('def ') || Boolean(gate.isDslGeneric));
    code.isGeneric = Boolean(gate.isGeneric ?? gate.isDslGeneric ?? false);
    code.type = gate.type || (code.isGeneric ? 'generic' : 'custom');
    if (gate.isDslGeneric || code.type === 'generic') {
      code.dslExpression = (gate.dslExpression || '').trim();
    }
    code.createdBy = gate.createdBy || localStorage.getItem('gateAuthor') || localStorage.getItem('userEmail') || undefined;
    const cleanExpr = (gate.dslExpression || '').trim().replace(/⊗/g, '&');
    code.dslExpression = cleanExpr ? cleanExpr : null;
    return this.client.post<any>(environment.tp3Url + 'qiskit/saveCode', code);
  }

  deleteFromServer(gate: EdGate) {
    return this.client.delete<any>(environment.tp3Url + 'qiskit/deleteGate/' + encodeURIComponent(gate.name || ''));
  }

  getQiskitMatrix(info: any) {
    return this.client.put<any>(environment.tp3Url + 'unitaryMatrix/getMatrix', info);
  }

  getCode(info: any) {
    return this.client.put<any>(environment.tp3Url + 'qiskit/getCode', info);
  }

  saveCode(qiskitCode: QiskitCode) {
    if (!qiskitCode.createdBy) {
      qiskitCode.createdBy = localStorage.getItem('gateAuthor') || localStorage.getItem('userEmail') || undefined;
    }
    return this.client.post<any>(environment.tp3Url + 'qiskit/saveCode', qiskitCode);
  }

  getCustomizedGates() {
    return this.client.get<any[]>(environment.tp3Url + 'qiskit/getCustomizedGates');
  }

  getBasicGates() {
    return this.client.get<any[]>(environment.tp3Url + 'qiskit/getBasicGates');
  }

  getGenericGates() {
    return this.client.get<any[]>(environment.tp3Url + 'qiskit/getGenericGates');
  }
}
