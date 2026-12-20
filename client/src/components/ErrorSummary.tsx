import { useEffect, useRef } from 'react';

export interface Problem {
  /** The id of the field to link to. Leave out for a problem that belongs to no single field. */
  field?: string;
  message: string;
}

/** Lists what went wrong when a form is submitted, takes focus so it is read at once, and links each item to its field. */
export function ErrorSummary({ problems }: { problems: Problem[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (problems.length) box.current?.focus(); }, [problems]);
  if (!problems.length) return null;
  return (
    <div className="alert alert-error error-summary" role="alert" tabIndex={-1} ref={box} aria-labelledby="error-summary-title">
      <h3 id="error-summary-title">There is a problem</h3>
      <ul>
        {problems.map((problem) => (
          <li key={`${problem.field ?? 'form'}:${problem.message}`}>
            {problem.field ? (
              <a href={`#${problem.field}`} onClick={(event) => { event.preventDefault(); document.getElementById(problem.field!)?.focus(); }}>{problem.message}</a>
            ) : problem.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One error message beside a form. It takes focus each time a new message appears, so it is not missed. */
export function FormAlert({ message }: { message: string }) {
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (message) box.current?.focus(); }, [message]);
  if (!message) return null;
  return <p role="alert" tabIndex={-1} ref={box} className="alert alert-error">{message}</p>;
}

/** Problems for the key and name fields shared by both create forms. */
export function keyAndNameProblems(key: string, name: string, existing: readonly string[] = [], strict = false): Problem[] {
  const problems: Problem[] = [];
  const trimmed = key.trim();
  if (!trimmed) problems.push({ field: 'new-key', message: 'Enter a flag key, for example checkout_v3_beta.' });
  else if (strict && !/^[a-z0-9][a-z0-9_-]*$/.test(trimmed)) problems.push({ field: 'new-key', message: 'Use lowercase letters, digits, _ or - in the flag key and start with a letter or digit, for example checkout_v3_beta.' });
  else if (existing.includes(trimmed)) problems.push({ field: 'new-key', message: `A flag with the key "${trimmed.slice(0, 60)}" already exists. Choose a different key.` });
  if (!name.trim()) problems.push({ field: 'new-name', message: 'Enter a display name, for example Instant checkout.' });
  return problems;
}
