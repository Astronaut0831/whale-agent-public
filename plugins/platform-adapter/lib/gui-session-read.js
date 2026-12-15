export async function readSessionAsOfSeq(broker, sessionId) {
  try {
    const list = await broker.call('session/list', { _request: {} });
    const item = ((list && list.items) || []).find((x) => x && x.sessionId === sessionId);
    return Number(item && item.projections && item.projections.asOfSeq || 0);
  } catch {
    return 0;
  }
}

export async function readSessionRecords(broker, sessionId, throughSeq) {
  try {
    const page = await broker.call('session/page', {
      request: {
        address: { kind: 'session', sessionId },
        throughSeq,
        beforeSeq: throughSeq + 1,
        maxMessages: 1000,
      },
    });
    return (page && page.records) || [];
  } catch {
    return [];
  }
}
