package edu.uclm.tp3.http;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import edu.uclm.tp3.common.model.CodeTemplate;
import edu.uclm.tp3.common.model.QiskitCode;
import edu.uclm.tp3.dao.QiskitCodeDao;
import edu.uclm.tp3.qiskit.NewQiskitCoder;

@RestController
@RequestMapping("qiskit")
@CrossOrigin("*")
public class QiskitController {

	@Autowired
	private NewQiskitCoder coder;

	@Autowired
	private QiskitCodeDao qiskitCodeDao;

	@GetMapping("/getCustomizedGates")
	public List<QiskitCode> getCustomizedGates() {
		return this.qiskitCodeDao.findAll();
	}

	@GetMapping("/getBasicGates")
	public List<QiskitCode> getBasicGates() {
		return this.qiskitCodeDao.findByTypeIgnoreCase("genericBasic");
	}

	@GetMapping("/getGenericGates")
	public List<QiskitCode> getGenericGates() {
		return this.qiskitCodeDao.findByTypeIgnoreCase("generic");
	}

	@DeleteMapping("/deleteGate/{name}")
	public void deleteGate(@PathVariable String name) {
		Optional<QiskitCode> existing = this.qiskitCodeDao.findById(name);
		if (existing.isPresent() && "genericBasic".equalsIgnoreCase(existing.get().getType())) {
			throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Built-in basic gates cannot be deleted");
		}
		try {
			this.qiskitCodeDao.deleteById(name);
		} catch (Exception e) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not delete gate: " + name);
		}
	}

	@PostMapping("/saveCode")
	public QiskitCode saveCode(@RequestBody Map<String, Object> info) {
		if (info == null || info.get("name") == null || info.get("name").toString().trim().isEmpty()) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Gate name is required");
		}

		QiskitCode code = new QiskitCode();
		code.setName(info.get("name").toString().trim());
		code.setDescription(info.get("description") != null ? info.get("description").toString() : "");

		Object isFnObj = info.get("isFunction");
		if (isFnObj == null) {
			isFnObj = info.get("function");
		}
		code.setFunction(isFnObj != null && Boolean.parseBoolean(isFnObj.toString()));

		if (info.get("lines") instanceof List<?> lines) {
			StringBuilder sb = new StringBuilder();
			for (Object line : lines) {
				sb.append(line != null ? line.toString() : "").append("\n");
			}
			code.setCode(sb.toString());
		} else if (info.get("code") != null) {
			code.setCode(info.get("code").toString());
		} else {
			code.setCode("");
		}

		Object qubitsObj = info.get("qubits");
		if (qubitsObj instanceof Number num) {
			code.setQubits(num.intValue());
		} else if (qubitsObj != null) {
			try {
				code.setQubits(Integer.parseInt(qubitsObj.toString()));
			} catch (NumberFormatException e) {
				code.setQubits(1);
			}
		} else {
			code.setQubits(1);
		}

		if (info.containsKey("isGeneric") && info.get("isGeneric") != null) {
			code.setGeneric(Boolean.parseBoolean(info.get("isGeneric").toString()));
		} else if (info.containsKey("generic") && info.get("generic") != null) {
			code.setGeneric(Boolean.parseBoolean(info.get("generic").toString()));
		}

		if (info.containsKey("type") && info.get("type") != null && !info.get("type").toString().trim().isEmpty()) {
			code.setType(info.get("type").toString().trim());
		} else {
			code.setType(code.isGeneric() ? "generic" : "custom");
		}

		if (info.containsKey("dslExpression") || info.containsKey("dsl_expression")) {
			Object exprObj = info.containsKey("dslExpression") ? info.get("dslExpression") : info.get("dsl_expression");
			String exprStr = exprObj != null ? exprObj.toString().trim().replace("⊗", "&") : "";
			code.setDslExpression(exprStr.isEmpty() ? null : exprStr);
		} else {
			this.qiskitCodeDao.findById(code.getName())
					.map(QiskitCode::getDslExpression)
					.ifPresent(code::setDslExpression);
		}

		return this.qiskitCodeDao.save(code);
	}

	@SuppressWarnings("unchecked")
	@PutMapping("/getCode")
	public Map<String, String> getCode(@RequestBody Map<String, Object> info) {
		try {
			boolean reduce = info.containsKey("reduce") && (boolean) info.get("reduce");

			Map<String, Object> receivedTemplate = (Map<String, Object>) info.get("template");
			CodeTemplate template = new CodeTemplate();
			template.setFileName(receivedTemplate.get("fileName").toString());
			template.setCode(receivedTemplate.get("code").toString());

			String functionName = null;
			if (info.containsKey("functionName"))
				functionName = info.get("functionName").toString();

			int inputQubits = (int) info.get("inputQubits");
			int qubits = (int) info.get("qubits");
			String domain = info.get("domain").toString().trim().toUpperCase();

			Object receivedMatrixes = info.get("matrix");

			String code = this.coder.getCode(receivedMatrixes, inputQubits, qubits, domain, reduce, template, functionName);
			String expected = this.coder.getExpected(receivedMatrixes, qubits - inputQubits);
			code = code.replace("#EXPECTED#", "expected = " + expected);
			Map<String, String> result = new HashMap<>();
			result.put("code", code);
			return result;
		} catch (Exception e) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Algo ha pasado al generar el código");
		}
	}
}
