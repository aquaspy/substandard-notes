import { Uuid } from '@standardnotes/domain-core'
import { AnyFeatureDescription, NativeFeatureIdentifier, FindNativeFeature } from '@standardnotes/features'
import { DecryptedItemInterface } from '@standardnotes/models'
import { Subscription } from '@standardnotes/responses'
import { FeatureStatus, ItemManagerInterface } from '@standardnotes/services'

const SubstandardNotesEntitledNativeFeatures = new Set<string>([
  NativeFeatureIdentifier.TYPES.AutobiographyTheme,
  NativeFeatureIdentifier.TYPES.DarkTheme,
  NativeFeatureIdentifier.TYPES.DynamicTheme,
  NativeFeatureIdentifier.TYPES.FuturaTheme,
  NativeFeatureIdentifier.TYPES.MidnightTheme,
  NativeFeatureIdentifier.TYPES.ProtonTheme,
  NativeFeatureIdentifier.TYPES.SolarizedDarkTheme,
  NativeFeatureIdentifier.TYPES.TitaniumTheme,
  NativeFeatureIdentifier.TYPES.TwoFactorAuth,
  NativeFeatureIdentifier.TYPES.NoteHistory30Days,
  NativeFeatureIdentifier.TYPES.NoteHistory365Days,
  NativeFeatureIdentifier.TYPES.NoteHistoryUnlimited,
])

export class GetFeatureStatusUseCase {
  constructor(private items: ItemManagerInterface) {}

  execute(dto: {
    featureId: NativeFeatureIdentifier | Uuid
    firstPartyOnlineSubscription: Subscription | undefined
    firstPartyRoles: { online: string[] } | { offline: string[] } | undefined
    hasPaidAnyPartyOnlineOrOfflineSubscription: boolean
    inContextOfItem?: DecryptedItemInterface
  }): FeatureStatus {
    if (this.isFreeFeature(dto.featureId)) {
      return FeatureStatus.Entitled
    }

    const nativeFeature = this.findNativeFeature(dto.featureId)
    if (!nativeFeature) {
      return this.getThirdPartyFeatureStatus(dto.featureId)
    }

    if (nativeFeature.deprecated) {
      return this.getDeprecatedNativeFeatureStatus({
        nativeFeature,
        hasPaidAnyPartyOnlineOrOfflineSubscription: dto.hasPaidAnyPartyOnlineOrOfflineSubscription,
      })
    }

    return this.getNativeFeatureFeatureStatus({ featureId: dto.featureId })
  }

  findNativeFeature(featureId: NativeFeatureIdentifier | Uuid): AnyFeatureDescription | undefined {
    return FindNativeFeature(featureId.value)
  }

  private getDeprecatedNativeFeatureStatus(dto: {
    hasPaidAnyPartyOnlineOrOfflineSubscription: boolean
    nativeFeature: AnyFeatureDescription
  }): FeatureStatus {
    if (dto.hasPaidAnyPartyOnlineOrOfflineSubscription) {
      return FeatureStatus.Entitled
    } else {
      return FeatureStatus.NoUserSubscription
    }
  }

  private getNativeFeatureFeatureStatus(dto: {
    featureId: NativeFeatureIdentifier | Uuid
  }): FeatureStatus {
    return SubstandardNotesEntitledNativeFeatures.has(dto.featureId.value)
      ? FeatureStatus.Entitled
      : FeatureStatus.NoUserSubscription
  }

  private getThirdPartyFeatureStatus(uuid: Uuid): FeatureStatus {
    const component = this.items.getDisplayableComponents().find((candidate) => candidate.uuid === uuid.value)

    if (!component) {
      return FeatureStatus.NoUserSubscription
    }

    if (component.isExpired) {
      return FeatureStatus.InCurrentPlanButExpired
    }

    return FeatureStatus.Entitled
  }

  private isFreeFeature(featureId: NativeFeatureIdentifier) {
    return [
      NativeFeatureIdentifier.TYPES.DarkTheme,
      NativeFeatureIdentifier.TYPES.PlainEditor,
      NativeFeatureIdentifier.TYPES.ProtonTheme,
    ].includes(featureId.value)
  }
}
