/**
 * Server-side submission validation.
 *
 * Validates submitted data against the form's field definitions.
 * These rules mirror what the client-side script checks, but server
 * validation is authoritative — never trust the client.
 */

import { configureCoercion, formatResult } from "@conform-to/zod/v4/future";
import { z } from "zod";

import type { FormField } from "./types.js";

export interface ValidationError {
	field: string;
	message: string;
}

export interface ValidationResult {
	valid: boolean;
	errors: ValidationError[];
	/** Sanitized/coerced values */
	data: Record<string, unknown>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_RE = /^https?:\/\/.+/;
const TEL_RE = /^[+(\d][\d\s()-]*$/;

/**
 * Submitted values arrive as strings: trim them, treat blank answers as missing,
 * and read a checkbox's `on` (or `true` / `1`) as checked.
 */
const { coerceFormValue } = configureCoercion({
	stripEmptyString: (value) => {
		const trimmed = value.trim();
		return trimmed === "" ? undefined : trimmed;
	},
	type: { boolean: (text) => text === "on" || text === "true" || text === "1" },
});

/**
 * The `pattern` attribute as the browser applies it: the whole value must
 * match, and a pattern the browser can't compile is ignored.
 */
function htmlPattern(pattern: string): RegExp | null {
	try {
		return new RegExp(`^(?:${pattern})$`, "v");
	} catch {
		return null;
	}
}

/** One field's rules, matching what the browser checks from the rendered attributes. */
function fieldSchema(field: FormField): z.ZodType {
	const { label, validation: rules } = field;
	// A missing answer fails as required; any other value of the wrong shape is invalid.
	const missing =
		(otherwise: string) =>
		(issue: { input: unknown }): string =>
			issue.input === undefined ? `${label} is required` : otherwise;
	const options = field.options ? new Set(field.options.map((o) => o.value)) : null;

	let schema: z.ZodType;
	switch (field.type) {
		case "checkbox":
			schema = z.boolean({ error: missing(`${label} has an invalid value`) });
			break;
		case "number": {
			let number = z.number({ error: missing(`${label} must be a number`) });
			if (rules?.min !== undefined)
				number = number.min(rules.min, `${label} must be at least ${rules.min}`);
			if (rules?.max !== undefined)
				number = number.max(rules.max, `${label} must be at most ${rules.max}`);
			schema = number;
			break;
		}
		case "checkbox-group":
			schema = z
				.array(z.string(), { error: missing(`${label} has an invalid value`) })
				.refine((values) => !options || values.every((v) => options.has(v)), {
					error: `${label} contains an invalid selection`,
				});
			break;
		default: {
			let text = z.string({ error: missing(`${label} has an invalid value`) });
			// The type check comes first; a value of the wrong type reports nothing else.
			const typeCheck = { abort: true } as const;
			if (field.type === "email") {
				text = text.regex(EMAIL_RE, {
					error: `${label} must be a valid email address`,
					...typeCheck,
				});
			} else if (field.type === "url") {
				text = text.regex(URL_RE, { error: `${label} must be a valid URL`, ...typeCheck });
			} else if (field.type === "tel") {
				text = text.regex(TEL_RE, { error: `${label} must be a valid phone number`, ...typeCheck });
			} else if (field.type === "date") {
				text = text.refine((v) => !Number.isNaN(Date.parse(v)), {
					error: `${label} must be a valid date`,
					...typeCheck,
				});
			} else if ((field.type === "select" || field.type === "radio") && options) {
				text = text.refine((v) => options.has(v), {
					error: `${label} has an invalid selection`,
					...typeCheck,
				});
			}
			if (rules?.minLength !== undefined) {
				text = text.min(rules.minLength, `${label} must be at least ${rules.minLength} characters`);
			}
			if (rules?.maxLength !== undefined) {
				text = text.max(rules.maxLength, `${label} must be at most ${rules.maxLength} characters`);
			}
			const pattern = rules?.pattern ? htmlPattern(rules.pattern) : null;
			if (pattern) {
				text = text.regex(pattern, rules?.patternMessage || `${label} has an invalid format`);
			}
			schema = text;
		}
	}
	return field.required ? schema : schema.optional();
}

/**
 * Validate submission data against form field definitions.
 *
 * Returns sanitized data with proper type coercion and all validation
 * errors. Conditionally hidden fields are excluded from validation
 * if their condition is not met. File fields are satisfied by an entry
 * in `fileFieldNames`, not by `data`, and are not copied into the result.
 */
export function validateSubmission(
	fields: FormField[],
	data: Record<string, unknown>,
	fileFieldNames: ReadonlySet<string> = new Set(),
): ValidationResult {
	const visible = fields.filter((f) => !f.condition || evaluateCondition(f.condition, data));
	const schema = coerceFormValue(
		z.object(
			Object.fromEntries(
				visible.filter((f) => f.type !== "file").map((f) => [f.name, fieldSchema(f)]),
			),
		),
	);
	const result = schema.safeParse(data);
	const fieldErrors = formatResult(result)?.fieldErrors ?? {};

	const errors: ValidationError[] = [];
	for (const field of visible) {
		if (field.type === "file") {
			if (field.required && !fileFieldNames.has(field.name)) {
				errors.push({ field: field.name, message: `${field.label} is required` });
			}
			continue;
		}
		for (const message of fieldErrors[field.name] ?? []) {
			errors.push({ field: field.name, message });
		}
	}

	if (!result.success || errors.length > 0) return { valid: false, errors, data: {} };
	const values = Object.entries(result.data as Record<string, unknown>).filter(
		([, value]) => value !== undefined,
	);
	return { valid: true, errors: [], data: Object.fromEntries(values) };
}

export function evaluateCondition(
	condition: { field: string; op: string; value?: string },
	data: Record<string, unknown>,
): boolean {
	const fieldValue = data[condition.field];
	// eslint-disable-next-line typescript/no-base-to-string -- form field value is a scalar at runtime
	const strValue = fieldValue === undefined || fieldValue === null ? "" : String(fieldValue);
	const isFilled = strValue !== "";

	switch (condition.op) {
		case "eq":
			return strValue === (condition.value ?? "");
		case "neq":
			return strValue !== (condition.value ?? "");
		case "filled":
			return isFilled;
		case "empty":
			return !isFilled;
		default:
			return true;
	}
}
