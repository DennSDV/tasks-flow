/**
 * `remote-bridge` namespace dictionaries: the protocol v1 pairing panel copy and
 * the header of an interactive card (§35.11).
 *
 * The panel has one job — put the live one-shot code in front of the operator as
 * a QR symbol — so its copy carries what to do with the symbol, how long it
 * lives, what kind of address the phone will dial, why the code is single-use,
 * and that the app is still in testing: the reader is told what they are joining
 * and where to ask about it. No key renders the public origin: the symbol
 * already carries it, and a durable public hostname printed as text would
 * outlive every screenshot it appears in. A LAN literal is not that fact — it
 * answers only inside the network this page is already on — so the LAN line
 * keeps naming it. No key states how the host finds either address, and no key
 * names the wire protocol: both are implementation facts the reader cannot act
 * on.
 *
 * The card's keys say only what the transcript row can act on: whether the page
 * is still waiting for the operator, that it is over, that this desktop renders
 * without answering, and that a page carrying nothing or too much draws a
 * sentence instead of a frame.
 */


/** The English dictionary, the key-set source of truth for this namespace. */
export const en = {
  'entry.label': 'Pair an iPhone',
  'title': 'iOS app pairing',
  'subtitle': 'Scan the QR code with the iOS app (beta) to connect an iPhone to this computer. The code is shown only on this machine.',
  'state.reading': 'Requesting a pairing code…',
  'pair.qrLabel': 'Pairing QR code',
  'pair.countdown': '{s} s left',
  'pair.expired': 'The pairing code expired',
  'pair.refresh': 'New code',
  'pair.usedHint': 'The code is single-use: pairing spends it, and a new code voids the previous one.',
  'origin.public': 'The QR code carries the public address: the iPhone connects to this computer as soon as it scans',
  'origin.lan': 'The QR code points at the LAN address {origin}: the iPhone must be on the same network',
  'origin.missing': 'No public address found: set the connection address in the app to your public relay first, then scan. {host} (this page) is reachable only from this machine.',
  'community.invite': 'The iOS app is in beta. Come talk to us on Discord',
  'forbidden.title': 'This page is not open on this machine',
  'forbidden.body': 'Pairing codes can only be read from the machine itself. Open http://127.0.0.1:<port> in a browser on this machine and retry.',
  'failed.title': 'Could not read a pairing code',
  'failed.body': 'The host answered HTTP {status}. Reload the page and retry.',
  'unreachable.title': 'Cannot reach the local host',
  'unreachable.body': 'The request never reached the host. Check that dsh web is still running and retry.',
  'action.close': 'Close',
  'action.copy': 'Copy pairing code',
  'action.copied': 'Copied',
  'action.copyFailed': 'Copy failed',
  'action.retry': 'Retry',
  'card.waiting': 'Waiting for you',
  'card.settled': 'Settled',
  'card.answerOnPhone': 'Answer on the phone',
  'card.interacted': 'The page sent an action, but this desktop does not answer: answer on the phone',
  'card.frameLabel': 'Page card',
  'card.empty': 'This call carried no page to render',
  'card.oversize': 'The page is over the size limit and was not rendered',
}

/** Every key the `remote-bridge` namespace carries. */
export type RemoteBridgeKey = keyof typeof en
