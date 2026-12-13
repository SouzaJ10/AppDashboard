export type ClassificacaoEstoque = {
  label: "Zerado" | "Crítico" | "OK";
  tone: "destructive" | "warning" | "success";
};

export function classificarEstoque(
  estoque: number,
  minimo: number,
): ClassificacaoEstoque {
  if (estoque <= 0) {
    return {
      label: "Zerado",
      tone: "destructive",
    };
  }

  if (estoque <= minimo) {
    return {
      label: "Crítico",
      tone: "warning",
    };
  }

  return {
    label: "OK",
    tone: "success",
  };
}
