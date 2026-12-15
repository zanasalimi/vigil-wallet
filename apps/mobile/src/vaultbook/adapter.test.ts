import { adapterDeps, ownerBook } from '../../test/fakes/adapter';
import { createVaultsService, unavailableVaultsService } from './adapter';
import type { VaultsService } from './service';

describe('createVaultsService', () => {
  it('has an answer for everything the screens can ask', () => {
    const real = createVaultsService(adapterDeps());
    const missing = (Object.keys(unavailableVaultsService) as (keyof VaultsService)[]).filter(
      (name) => typeof real[name] !== 'function',
    );
    expect(missing).toEqual([]);
    expect(Object.keys(real).sort()).toEqual(Object.keys(unavailableVaultsService).sort());
  });

  it('keeps the chosen segment in the persona, so the other persona never sees it', () => {
    const deps = adapterDeps();
    const service = createVaultsService(deps);
    expect(service.selectedSegment()).toBe('owned');
    service.selectSegment('guarded');
    expect(service.selectedSegment()).toBe('guarded');
    expect(deps.persona.get().vaultSegment).toBe('guarded');
    const other = createVaultsService(adapterDeps());
    expect(other.selectedSegment()).toBe('owned');
  });

  it('lists the book through the snapshot', async () => {
    const service = createVaultsService(adapterDeps({ book: ownerBook }));
    const result = await service.snapshot();
    expect(result.ok && result.value.owned).toHaveLength(1);
  });

  it('starts a pairing flow of its own for each call', () => {
    const service = createVaultsService(adapterDeps());
    const first = service.startPairing({ kind: 'replace', vaultId: 'aa', ownerName: 'Ana' });
    const second = service.startPairing({ kind: 'replace', vaultId: 'aa', ownerName: 'Ana' });
    expect(first).not.toBe(second);
  });

  it('does not take a handed-over vault until the signer can name it', async () => {
    const service = createVaultsService(adapterDeps());
    expect(await service.restoreVault(['vgp1:1/1:AAAA'])).toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });
});
