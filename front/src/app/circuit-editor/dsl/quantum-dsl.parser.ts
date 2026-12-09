import { ASTNode, AssignmentNode, CallNode, IdentNode, isIdentNode, RangeArg, RepeatNode, SequenceNode, TargetNode, TensorNode } from './quantum-dsl.model';

export type TokenType =
  | 'IDENTIFIER'
  | 'NUMBER'
  | 'STRING'
  | 'DOT'       // · or • or *
  | 'TENSOR'    // ⊗ or ||
  | 'AT'        // @
  | 'DOTDOT'    // ..
  | 'LBRACKET'  // [
  | 'RBRACKET'  // ]
  | 'LBRACE'    // {
  | 'RBRACE'    // }
  | 'LPAREN'    // (
  | 'RPAREN'    // )
  | 'COMMA'     // ,
  | 'EQUALS'    // =
  | 'PLUS'      // +
  | 'MINUS'     // -
  | 'SLASH'     // /
  | 'EOF';

export interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

export class QuantumDslLexer {
  private pos = 0;

  constructor(private input: string) { }

  public tokenize(): Token[] {
    const tokens: Token[] = [];
    while (this.pos < this.input.length) {
      const char = this.input[this.pos];

      if (/\s/.test(char)) {
        this.pos++;
        continue;
      }

      if (char === '·' || char === '•' || char === '*') {
        tokens.push({ type: 'DOT', value: char, pos: this.pos++ });
      } else if (char === '⊗') {
        tokens.push({ type: 'TENSOR', value: char, pos: this.pos++ });
      } else if (char === '|' && this.input[this.pos + 1] === '|') {
        tokens.push({ type: 'TENSOR', value: '||', pos: this.pos });
        this.pos += 2;
      } else if (char === '@') {
        tokens.push({ type: 'AT', value: char, pos: this.pos++ });
      } else if (char === '.' && this.input[this.pos + 1] === '.') {
        tokens.push({ type: 'DOTDOT', value: '..', pos: this.pos });
        this.pos += 2;
      } else if (char === '=') {
        tokens.push({ type: 'EQUALS', value: char, pos: this.pos++ });
      } else if (char === '(') {
        tokens.push({ type: 'LPAREN', value: char, pos: this.pos++ });
      } else if (char === ')') {
        tokens.push({ type: 'RPAREN', value: char, pos: this.pos++ });
      } else if (char === '[') {
        tokens.push({ type: 'LBRACKET', value: char, pos: this.pos++ });
      } else if (char === ']') {
        tokens.push({ type: 'RBRACKET', value: char, pos: this.pos++ });
      } else if (char === '{') {
        tokens.push({ type: 'LBRACE', value: char, pos: this.pos++ });
      } else if (char === '}') {
        tokens.push({ type: 'RBRACE', value: char, pos: this.pos++ });
      } else if (char === ',') {
        tokens.push({ type: 'COMMA', value: char, pos: this.pos++ });
      } else if (char === '+') {
        tokens.push({ type: 'PLUS', value: char, pos: this.pos++ });
      } else if (char === '-') {
        tokens.push({ type: 'MINUS', value: char, pos: this.pos++ });
      } else if (char === '/') {
        tokens.push({ type: 'SLASH', value: char, pos: this.pos++ });
      } else if (char === '\'' || char === '"') {
        const quote = char;
        const start = this.pos++;
        let strVal = '';
        while (this.pos < this.input.length && this.input[this.pos] !== quote) {
          strVal += this.input[this.pos++];
        }
        if (this.pos >= this.input.length) {
          throw new Error(`Unterminated string literal at position ${start}`);
        }
        this.pos++;
        tokens.push({ type: 'STRING', value: strVal, pos: start });
      } else if (/[0-9]/.test(char)) {
        const start = this.pos;
        let numStr = '';
        while (this.pos < this.input.length) {
          const c = this.input[this.pos];
          if (/[0-9]/.test(c)) {
            numStr += this.input[this.pos++];
          } else if (c === '.' && this.input[this.pos + 1] !== '.') {
            numStr += this.input[this.pos++];
          } else {
            break;
          }
        }
        tokens.push({ type: 'NUMBER', value: numStr, pos: start });
      } else if (/[a-zA-Z_√]/.test(char)) {
        const start = this.pos;
        let idStr = '';
        while (this.pos < this.input.length) {
          const c = this.input[this.pos];
          if (/[a-zA-Z0-9_√†]/.test(c)) {
            idStr += this.input[this.pos++];
          } else if (c === '^') {
            idStr += this.input[this.pos++];
            if (this.pos < this.input.length && (this.input[this.pos] === '-' || this.input[this.pos] === '⁻')) {
              idStr += this.input[this.pos++];
            }
            while (this.pos < this.input.length && /[0-9½¼¹\.\/]/.test(this.input[this.pos])) {
              idStr += this.input[this.pos++];
            }
          } else if (/[½¼⁻¹]/.test(c)) {
            idStr += this.input[this.pos++];
          } else {
            break;
          }
        }
        tokens.push({ type: 'IDENTIFIER', value: idStr, pos: start });
      } else {
        throw new Error(`Unexpected character '${char}' at position ${this.pos}`);
      }
    }

    tokens.push({ type: 'EOF', value: '', pos: this.pos });
    return tokens;
  }
}

export class QuantumDslParser {
  private tokens: Token[] = [];
  private current = 0;

  constructor(input: string) {
    const lexer = new QuantumDslLexer(input);
    this.tokens = lexer.tokenize();
  }

  public parse(): ASTNode {
    if (this.isAtEnd()) {
      return { type: 'SEQUENCE', children: [] } as SequenceNode;
    }

    let result: ASTNode;
    if (this.check('IDENTIFIER') && this.checkNext('EQUALS')) {
      const idToken = this.advance();
      this.advance(); // consume '='
      const expr = this.parseSequence();
      result = {
        type: 'ASSIGNMENT',
        identifier: idToken.value,
        expression: expr
      } as AssignmentNode;
    } else {
      result = this.parseSequence();
    }

    if (!this.isAtEnd()) {
      throw new Error(`Unexpected token '${this.peek().value}' at position ${this.peek().pos}`);
    }

    return result;
  }

  private parseSequence(): ASTNode {
    const children: ASTNode[] = [];
    children.push(this.parseTensor());

    while (this.match('DOT')) {
      children.push(this.parseTensor());
    }

    if (children.length === 1) {
      return children[0];
    }
    return { type: 'SEQUENCE', children } as SequenceNode;
  }

  private parseTensor(): ASTNode {
    const children: ASTNode[] = [];
    children.push(this.parseRepeatable());

    while (this.match('TENSOR')) {
      children.push(this.parseRepeatable());
    }

    if (children.length === 1) {
      return children[0];
    }
    return { type: 'TENSOR', children } as TensorNode;
  }

  private parseRepeatable(): ASTNode {
    let base = this.parsePrimary();

    while (this.check('AT') || this.check('LBRACE')) {
      if (this.match('AT')) {
        const qubits = this.parseTargetSpec();
        base = { type: 'TARGET', body: base, qubits } as TargetNode;
      } else if (this.match('LBRACE')) {
        let count: number | IdentNode;
        if (this.check('NUMBER')) {
          const countToken = this.advance();
          const parsed = parseInt(countToken.value, 10);
          if (isNaN(parsed)) {
            throw new Error(`Invalid repetition count '${countToken.value}' at position ${countToken.pos}`);
          }
          count = parsed;
        } else if (this.check('IDENTIFIER')) {
          const countToken = this.advance();
          count = { type: 'IDENT', name: countToken.value } as IdentNode;
        } else {
          throw new Error(`Expected repetition count or variable (e.g. {2} or {k}) inside { } at position ${this.peek().pos}`);
        }
        this.consume('RBRACE', "Expected '}' after repetition count");
        base = { type: 'REPEAT', body: base, count } as RepeatNode;
      }
    }

    return base;
  }

  private parseTargetSpec(): any {
    if (this.match('LBRACKET')) {
      if (this.check('RBRACKET')) {
        throw new Error(`Target qubit list '@ []' cannot be empty at position ${this.peek().pos}`);
      }
      const first = this.parseArgument();
      if (this.match('DOTDOT')) {
        const end = this.parseArgument();
        this.consume('RBRACKET', "Expected ']' after target qubit range");
        return { type: 'RANGE', start: first, end } as RangeArg;
      }
      const items: any[] = [first];
      while (this.match('COMMA')) {
        items.push(this.parseArgument());
      }
      this.consume('RBRACKET', "Expected ']' at end of target qubit list");
      return items;
    }

    const single = this.parseArgument();
    if (this.match('DOTDOT')) {
      const end = this.parseArgument();
      return { type: 'RANGE', start: single, end } as RangeArg;
    }
    return single;
  }

  private parsePrimary(): ASTNode {
    if (this.match('LBRACKET')) {
      const expr = this.parseSequence();
      this.consume('RBRACKET', "Expected ']' at end of block");
      return expr;
    }

    if (this.match('LPAREN')) {
      const expr = this.parseSequence();
      this.consume('RPAREN', "Expected ')' at end of expression");
      return expr;
    }

    if (this.match('IDENTIFIER')) {
      const name = this.previous().value;
      const args: any[] = [];

      if (this.match('LPAREN')) {
        if (!this.check('RPAREN')) {
          do {
            args.push(this.parseArgument());
          } while (this.match('COMMA'));
        }
        this.consume('RPAREN', "Expected ')' after function arguments");
      }

      return { type: 'CALL', name, args } as CallNode;
    }

    throw new Error(`Unexpected token at position ${this.peek().pos}: '${this.peek().value}'`);
  }

  private parseArgument(): any {
    if (this.match('PLUS')) {
      if (this.match('NUMBER')) return parseFloat(this.previous().value);
      return '+';
    }
    if (this.match('MINUS')) {
      if (this.match('NUMBER')) return -parseFloat(this.previous().value);
      return '-';
    }

    let left: any;
    if (this.match('NUMBER')) {
      left = parseFloat(this.previous().value);
    } else if (this.match('STRING')) {
      left = this.previous().value;
    } else if (this.match('IDENTIFIER')) {
      const val = this.previous().value;
      if (val.toLowerCase() === 'pi') left = Math.PI;
      else if (val.toLowerCase() === 'true') left = true;
      else if (val.toLowerCase() === 'false') left = false;
      else left = { type: 'IDENT', name: val } as IdentNode;
    } else if (this.match('LBRACKET')) {
      const items: any[] = [];
      if (!this.check('RBRACKET')) {
        do {
          items.push(this.parseArgument());
        } while (this.match('COMMA'));
      }
      this.consume('RBRACKET', "Expected ']' at end of array argument");
      return items;
    } else {
      throw new Error(`Invalid argument syntax near '${this.peek().value}' at position ${this.peek().pos}`);
    }

    if (this.match('MINUS')) {
      const right = this.parseArgument();
      const lStr = isIdentNode(left) ? left.name : (left === Math.PI ? 'math.pi' : left);
      const rStr = isIdentNode(right) ? right.name : (right === Math.PI ? 'math.pi' : right);
      if (typeof left === 'number' && typeof right === 'number' && left !== Math.PI && right !== Math.PI) return left - right;
      return `${lStr} - ${rStr}`;
    }
    if (this.match('PLUS')) {
      const right = this.parseArgument();
      const lStr = isIdentNode(left) ? left.name : (left === Math.PI ? 'math.pi' : left);
      const rStr = isIdentNode(right) ? right.name : (right === Math.PI ? 'math.pi' : right);
      if (typeof left === 'number' && typeof right === 'number' && left !== Math.PI && right !== Math.PI) return left + right;
      return `${lStr} + ${rStr}`;
    }
    if (this.match('SLASH')) {
      const right = this.parseArgument();
      const lStr = isIdentNode(left) ? left.name : (left === Math.PI ? 'math.pi' : left);
      const rStr = isIdentNode(right) ? right.name : (right === Math.PI ? 'math.pi' : right);
      if (typeof left === 'number' && typeof right === 'number' && right !== 0 && left !== Math.PI && right !== Math.PI) return left / right;
      return `${lStr} / ${rStr}`;
    }
    if (this.check('DOT') && this.peek().value === '*') {
      this.advance();
      const right = this.parseArgument();
      const lStr = isIdentNode(left) ? left.name : (left === Math.PI ? 'math.pi' : left);
      const rStr = isIdentNode(right) ? right.name : (right === Math.PI ? 'math.pi' : right);
      if (typeof left === 'number' && typeof right === 'number' && left !== Math.PI && right !== Math.PI) return left * right;
      return `${lStr} * ${rStr}`;
    }

    return left;
  }

  private match(...types: TokenType[]): boolean {
    for (const type of types) {
      if (this.check(type)) {
        this.advance();
        return true;
      }
    }
    return false;
  }

  private check(type: TokenType): boolean {
    if (this.isAtEnd()) return false;
    return this.peek().type === type;
  }

  private checkNext(type: TokenType): boolean {
    if (this.current + 1 >= this.tokens.length) return false;
    return this.tokens[this.current + 1].type === type;
  }

  private advance(): Token {
    if (!this.isAtEnd()) this.current++;
    return this.previous();
  }

  private isAtEnd(): boolean {
    return this.peek().type === 'EOF';
  }

  private peek(): Token {
    return this.tokens[this.current];
  }

  private previous(): Token {
    return this.tokens[this.current - 1];
  }

  private consume(type: TokenType, message: string): Token {
    if (this.check(type)) return this.advance();
    throw new Error(`${message}. Found '${this.peek().value}' at pos ${this.peek().pos}`);
  }
}
