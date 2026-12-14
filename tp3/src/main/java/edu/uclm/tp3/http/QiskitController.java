package edu.uclm.tp3.http;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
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
import edu.uclm.tp3.common.model.GateDependency;
import edu.uclm.tp3.common.model.QiskitCode;
import edu.uclm.tp3.dao.GateDependencyDao;
import edu.uclm.tp3.dao.QiskitCodeDao;
import edu.uclm.tp3.qiskit.NewQiskitCoder;

@RestController
@RequestMapping("qiskit")
@CrossOrigin("*")
public class QiskitController {

	private static final Pattern DEF_FN_PATTERN = Pattern.compile("def\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*\\(");
	private static final Pattern CALL_FN_PATTERN = Pattern.compile("\\b([A-Za-z_][A-Za-z0-9_]*)\\s*\\(");

	@Autowired
	private NewQiskitCoder coder;

	@Autowired
	private QiskitCodeDao qiskitCodeDao;

	@Autowired
	private GateDependencyDao gateDependencyDao;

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

	@GetMapping("/dependencies/{name}")
	public Map<String, List<String>> getGateDependencies(@PathVariable String name) {
		List<String> uses = this.gateDependencyDao.findByParentGate(name).stream()
				.map(GateDependency::getChildGate)
				.sorted()
				.toList();
		List<String> usedBy = this.gateDependencyDao.findByChildGate(name).stream()
				.map(GateDependency::getParentGate)
				.sorted()
				.toList();
		Map<String, List<String>> result = new HashMap<>();
		result.put("uses", uses);
		result.put("usedBy", usedBy);
		return result;
	}

	@DeleteMapping("/deleteGate/{name}")
	@Transactional
	public void deleteGate(@PathVariable String name) {
		Optional<QiskitCode> existing = this.qiskitCodeDao.findById(name);
		if (existing.isPresent() && "genericBasic".equalsIgnoreCase(existing.get().getType())) {
			throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Built-in basic gates cannot be deleted");
		}
		List<String> dependents = this.gateDependencyDao.findByChildGate(name).stream()
				.map(GateDependency::getParentGate)
				.sorted()
				.toList();
		if (!dependents.isEmpty()) {
			throw new ResponseStatusException(
					HttpStatus.CONFLICT,
					"Cannot delete '" + name + "' because it is used by: " + String.join(", ", dependents)
			);
		}
		try {
			this.gateDependencyDao.deleteByParentGate(name);
			this.gateDependencyDao.flush();
			this.qiskitCodeDao.deleteById(name);
		} catch (Exception e) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not delete gate: " + name);
		}
	}

	@PostMapping("/saveCode")
	@Transactional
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
			String rawType = info.get("type").toString().trim();
			if (!"custom".equals(rawType) && !"generic".equals(rawType) && !"genericBasic".equals(rawType)) {
				rawType = code.isGeneric() ? "generic" : "custom";
			}
			code.setType(rawType);
		} else {
			code.setType(code.isGeneric() ? "generic" : "custom");
		}

		Optional<QiskitCode> existing = this.qiskitCodeDao.findById(code.getName());

		// DSL expression: an explicit value (even empty) replaces it; if absent, keep the stored one
		if (info.containsKey("dslExpression")) {
			Object expr = info.get("dslExpression");
			String exprStr = expr != null ? expr.toString().trim() : "";
			code.setDslExpression(exprStr.isEmpty() ? null : exprStr);
		} else {
			existing.ifPresent(e -> code.setDslExpression(e.getDslExpression()));
		}

		// Creator: the original creator is kept when the gate is edited
		if (existing.isPresent() && existing.get().getCreatedBy() != null && !existing.get().getCreatedBy().isBlank()) {
			code.setCreatedBy(existing.get().getCreatedBy());
		} else if (info.get("createdBy") != null && !info.get("createdBy").toString().isBlank()) {
			code.setCreatedBy(info.get("createdBy").toString().trim());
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

		QiskitCode saved = this.qiskitCodeDao.saveAndFlush(code);
		syncGateDependencies(saved);
		return saved;
	}

	private void syncGateDependencies(QiskitCode parent) {
		List<QiskitCode> allGates = this.qiskitCodeDao.findAll();
		Map<String, String> fnToName = new HashMap<>();
		Map<String, String> lowerToName = new HashMap<>();
		for (QiskitCode g : allGates) {
			if (g.getName() == null) continue;
			lowerToName.put(g.getName().toLowerCase(), g.getName());
			if (g.getCode() != null) {
				Matcher dm = DEF_FN_PATTERN.matcher(g.getCode());
				if (dm.find()) {
					fnToName.put(dm.group(1).toLowerCase(), g.getName());
				}
			}
		}

		Set<String> children = new LinkedHashSet<>();
		String pyCode = parent.getCode() != null ? parent.getCode() : "";
		for (String line : pyCode.split("\\r?\\n")) {
			if (line.trim().startsWith("def ")) continue;
			Matcher cm = CALL_FN_PATTERN.matcher(line);
			while (cm.find()) {
				String fn = cm.group(1).toLowerCase();
				String target = fnToName.get(fn);
				if (target == null && fn.startsWith("get") && fn.length() > 3) {
					target = lowerToName.get(fn.substring(3));
				}
				if (target != null && !target.equals(parent.getName())) {
					children.add(target);
				}
			}
		}

		String dsl = parent.getDslExpression();
		if (dsl != null && !dsl.isBlank()) {
			int eq = dsl.indexOf('=');
			String rhs = eq >= 0 ? dsl.substring(eq + 1) : dsl;
			Matcher dm = CALL_FN_PATTERN.matcher(rhs);
			while (dm.find()) {
				String tok = dm.group(1);
				if ("I".equals(tok)) continue;
				String target = lowerToName.get(tok.toLowerCase());
				if (target != null && !target.equals(parent.getName())) {
					children.add(target);
				}
			}
		}

		this.gateDependencyDao.deleteByParentGate(parent.getName());
		this.gateDependencyDao.flush();
		List<GateDependency> toSave = new ArrayList<>();
		for (String child : children) {
			toSave.add(new GateDependency(parent.getName(), child));
		}
		if (!toSave.isEmpty()) {
			this.gateDependencyDao.saveAll(toSave);
		}
	}

	@GetMapping("/getGatesByCreator")
	public List<QiskitCode> getGatesByCreator(@org.springframework.web.bind.annotation.RequestParam String email) {
		return this.qiskitCodeDao.findByCreatedByIgnoreCase(email);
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
