/** Sin estado explícito y con «Mostrar completadas» apagado, el listado excluye lo cerrado. */
export const shouldHideClosed = (
  status: string,
  showCompleted: boolean,
): boolean => status === "ALL" && !showCompleted;
