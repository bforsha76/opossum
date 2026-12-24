export type ProjectCadMetadata = {
  workspaceName: string;
  projectReference: string | null;
  projectName: string;
};

// Quote every field, preserve commas/quotes/newlines, and prevent spreadsheet
// formula execution when a customer-supplied name or reference is imported.
function csvCell(value: string | null): string {
  let text = value ?? "";
  if (/^[\s\u0000-\u001f]*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text)) {
    text = "'" + text;
  }
  return '"' + text.replace(/"/g, '""') + '"';
}

export function projectCadMetadataCsv(project: ProjectCadMetadata): string {
  return [
    ["COMPANY_NAME", "PROJECT_NUMBER", "PROJECT_NAME"],
    [project.workspaceName, project.projectReference, project.projectName],
  ].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
