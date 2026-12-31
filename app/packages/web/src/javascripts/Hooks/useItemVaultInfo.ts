import { useApplication } from '@/Components/ApplicationProvider'
import {
  ContentType,
  DecryptedItemInterface,
  TrustedContactInterface,
  VaultListingInterface,
} from '@standardnotes/snjs'
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { useStateRef } from './useStateRef'

type ItemVaultInfo = {
  vault?: VaultListingInterface
  lastEditedByContact?: TrustedContactInterface
  sharedByContact?: TrustedContactInterface
}

export const useItemVaultInfo = (item: DecryptedItemInterface): ItemVaultInfo => {
  const application = useApplication()

  const [vault, setVault] = useState<VaultListingInterface>()
  const vaultRef = useStateRef(vault)
  const [lastEditedByContact, setLastEditedByContact] = useState<TrustedContactInterface>()
  const [sharedByContact, setSharedByContact] = useState<TrustedContactInterface>()

  const vaultsEnabled = application.featuresController.isVaultsEnabled()

  const updateInfo = useCallback(() => {
    if (!application.featuresController.isVaultsEnabled()) {
      return
    }

    setVault(application.vaultDisplayService.getItemVault(item))
    setLastEditedByContact((lastEditedBy) => application.sharedVaults.getItemLastEditedBy(item) || lastEditedBy)
    setSharedByContact(application.sharedVaults.getItemSharedBy(item))
  }, [application.featuresController, application.sharedVaults, application.vaultDisplayService, item])

  useLayoutEffect(() => {
    updateInfo()
  }, [updateInfo])

  /**
   * Do not subscribe at all while vaults are disabled: every list row mounts
   * this hook, and two streamItems observers per row dominated the item
   * manager's observer list. The hook is a no-op in that state (vault info
   * stays empty and callers render nothing), and subscriptions are created
   * again automatically if vaults are ever re-enabled.
   */
  useEffect(() => {
    if (!vaultsEnabled) {
      return
    }

    return application.items.streamItems(ContentType.TYPES.VaultListing, ({ changed, inserted }) => {
      const matchingItem = changed.concat(inserted).find((vault) => vault.uuid === vaultRef.current?.uuid)
      if (matchingItem) {
        setVault(matchingItem as VaultListingInterface)
      }
    })
  }, [application.items, vaultRef, vaultsEnabled])

  useEffect(() => {
    if (!vaultsEnabled) {
      return
    }

    return application.items.streamItems(ContentType.TYPES.Note, ({ changed }) => {
      const matchingItem = changed.find((note) => note.uuid === item.uuid)
      if (matchingItem) {
        updateInfo()
      }
    })
  }, [application.items, item.uuid, updateInfo, vaultsEnabled])

  return {
    vault,
    lastEditedByContact,
    sharedByContact,
  }
}
