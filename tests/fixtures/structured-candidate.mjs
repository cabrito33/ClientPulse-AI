export function syntheticCandidate(input) {
  const { presentation, tasks } = JSON.parse(input);
  return JSON.stringify({ sections: presentation.sections.map((type, index) => ({
    type,
    claims: index === 0 && tasks.length ? [{ text: "The task reduced incidents by 80%.", evidenceIds: [tasks[0].evidenceId] }] : [],
  })) });
}
