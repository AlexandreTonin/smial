export class SmialfileError extends Error {
  constructor(readonly issues: string[]) {
    super(issues.join("\n"));
    this.name = "SmialfileError";
  }
}
