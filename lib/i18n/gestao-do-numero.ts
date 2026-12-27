/** Os textos de desconectar, pausar nos links e remover número (fork NODZ). */
const ES: Record<string, string> = {
  "Abrir Rotatividade": "Abrir Rotación",
  "Atenção: é o último número disponível do grupo":
    "Atención: es el último número disponible del grupo",
  Desconectar: "Desconectar",
  "Ele sai da distribuição destes links; os outros números continuam recebendo:":
    "Sale de la distribución de estos enlaces; los otros números siguen recibiendo:",
  "Este é o número oficial da empresa. Só um administrador pode mexer nele.":
    "Este es el número oficial de la empresa. Solo un administrador puede modificarlo.",
  "Este é o último número disponível de um grupo de links. Ponha outro número no grupo antes, ou confirme que quer remover assim mesmo.":
    "Este es el último número disponible de un grupo de enlaces. Agrega otro número al grupo antes, o confirma que quieres quitarlo de todos modos.",
  "Este número não usa QR: ele não tem aparelho para desconectar.":
    "Este número no usa QR: no tiene un dispositivo que desconectar.",
  "Excluir assim mesmo": "Eliminar de todos modos",
  Grupo: "Grupo",
  link: "enlace",
  links: "enlaces",
  "Nenhum link usa este número.": "Ningún enlace usa este número.",
  "Nos links": "En los enlaces",
  "Não foi possível conferir os links que usam este número. Tente novamente.":
    "No se pudieron comprobar los enlaces que usan este número. Inténtalo de nuevo.",
  "Não foi possível conferir quais links usam este número.":
    "No se pudo comprobar qué enlaces usan este número.",
  "Não foi possível desconectar o número.": "No se pudo desconectar el número.",
  "Não recebe cliques de nenhum link.": "No recibe clics de ningún enlace.",
  "Número desconectado. Para voltar, leia o QR de novo.":
    "Número desconectado. Para volver, escanea el QR de nuevo.",
  "Número oficial da empresa: só um administrador mexe nele.":
    "Número oficial de la empresa: solo un administrador lo modifica.",
  "Número pausado nos links.": "Número pausado en los enlaces.",
  "Número reativado nos links.": "Número reactivado en los enlaces.",
  "O CRM sai deste WhatsApp: ele deixa de receber e enviar mensagens por aqui. As conversas ficam guardadas e o número continua na lista.":
    "El CRM sale de este WhatsApp: deja de recibir y enviar mensajes por aquí. Las conversaciones se guardan y el número sigue en la lista.",
  "O número saiu do WhatsApp, mas o CRM não gravou o novo estado. Use Atualizar saúde.":
    "El número salió de WhatsApp, pero el CRM no guardó el nuevo estado. Usa Actualizar salud.",
  "O serviço do WhatsApp não está configurado.": "El servicio de WhatsApp no está configurado.",
  "Para voltar, será preciso ler o QR com o celular do número.":
    "Para volver, habrá que escanear el QR con el celular del número.",
  "Pausado nos links": "Pausado en los enlaces",
  "Pausar só nos links": "Pausar solo en los enlaces",
  "Quem clicar vai ver a página de contingência até outro número entrar.":
    "Quien haga clic verá la página de contingencia hasta que entre otro número.",
  "Uma conexão está em andamento. Aguarde e tente novamente.":
    "Hay una conexión en curso. Espera e inténtalo de nuevo.",
  "Voltar a receber cliques": "Volver a recibir clics",
  "outro número disponível": "otro número disponible",
  "outros números disponíveis": "otros números disponibles",
};

export const TEXTOS_GESTAO_DO_NUMERO: Record<string, { es: string }> = Object.fromEntries(
  Object.entries(ES).map(([pt, es]) => [pt, { es }]),
);
