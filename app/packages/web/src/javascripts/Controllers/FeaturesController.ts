import { FeaturesClientInterface, InternalEventHandlerInterface } from '@standardnotes/services'
import { FeatureName, getFeatureNameLabel } from './FeatureName'
import { PremiumFeatureModalType } from '@/Components/PremiumFeaturesModal/PremiumFeatureModalType'
import { destroyAllObjectProperties } from '@/Utils'
import {
  ApplicationEvent,
  NativeFeatureIdentifier,
  InternalEventBusInterface,
  InternalEventInterface,
  RoleName,
} from '@standardnotes/snjs'
import { action, makeObservable, observable, runInAction, when } from 'mobx'
import { AbstractViewController } from './Abstract/AbstractViewController'
import { CrossControllerEvent } from './CrossControllerEvent'

export class FeaturesController extends AbstractViewController implements InternalEventHandlerInterface {
  hasFolders: boolean
  hasSmartViews: boolean
  entitledToFiles: boolean
  hasScrollToBottom: boolean
  hasRestoreEditorPosition: boolean
  premiumAlertFeatureName: string | undefined
  premiumAlertType: PremiumFeatureModalType | undefined = undefined

  override deinit() {
    super.deinit()
    ;(this.showPremiumAlert as unknown) = undefined
    ;(this.closePremiumAlert as unknown) = undefined
    ;(this.hasFolders as unknown) = undefined
    ;(this.hasSmartViews as unknown) = undefined
    ;(this.entitledToFiles as unknown) = undefined
    ;(this.hasScrollToBottom as unknown) = undefined
    ;(this.hasRestoreEditorPosition as unknown) = undefined
    ;(this.premiumAlertFeatureName as unknown) = undefined
    ;(this.premiumAlertType as unknown) = undefined

    destroyAllObjectProperties(this)
  }

  constructor(
    private features: FeaturesClientInterface,
    eventBus: InternalEventBusInterface,
  ) {
    super(eventBus)

    this.hasFolders = this.isEntitledToFolders()
    this.hasSmartViews = this.isEntitledToSmartViews()
    this.entitledToFiles = this.isEntitledToFiles()
    this.hasScrollToBottom = this.isEntitledToScrollToBottom()
    this.hasRestoreEditorPosition = this.isEntitledToRestoreEditorPosition()
    this.premiumAlertFeatureName = undefined

    makeObservable(this, {
      hasFolders: observable,
      hasSmartViews: observable,
      entitledToFiles: observable,
      hasScrollToBottom: observable,
      hasRestoreEditorPosition: observable,
      premiumAlertType: observable,
      premiumAlertFeatureName: observable,
      showPremiumAlert: action,
      closePremiumAlert: action,
      showPurchaseSuccessAlert: action,
    })

    eventBus.addEventHandler(this, CrossControllerEvent.DisplayPremiumModal)
    eventBus.addEventHandler(this, ApplicationEvent.DidPurchaseSubscription)
    eventBus.addEventHandler(this, ApplicationEvent.FeaturesAvailabilityChanged)
    eventBus.addEventHandler(this, ApplicationEvent.Launched)
    eventBus.addEventHandler(this, ApplicationEvent.LocalDataLoaded)
    eventBus.addEventHandler(this, ApplicationEvent.UserRolesChanged)

    this.showPremiumAlert = this.showPremiumAlert.bind(this)
    this.closePremiumAlert = this.closePremiumAlert.bind(this)
  }

  async handleEvent(event: InternalEventInterface): Promise<void> {
    switch (event.type) {
      case ApplicationEvent.DidPurchaseSubscription:
        this.showPurchaseSuccessAlert()
        break
      case ApplicationEvent.FeaturesAvailabilityChanged:
      case ApplicationEvent.Launched:
      case ApplicationEvent.LocalDataLoaded:
      case ApplicationEvent.UserRolesChanged:
        runInAction(() => {
          this.hasFolders = this.isEntitledToFolders()
          this.hasSmartViews = this.isEntitledToSmartViews()
          this.entitledToFiles = this.isEntitledToFiles()
          this.hasScrollToBottom = this.isEntitledToScrollToBottom()
          this.hasRestoreEditorPosition = this.isEntitledToRestoreEditorPosition()
        })
        break
      case CrossControllerEvent.DisplayPremiumModal:
        {
          const payload = event.payload as { featureName: string }
          void this.showPremiumAlert(payload.featureName)
        }
        break
    }
  }

  public async showPremiumAlert(featureName?: FeatureName | string): Promise<void> {
    // Substandard Notes has no paid plans: never show upgrade prompts.
    return
  }

  showPurchaseSuccessAlert = () => {
    // Substandard Notes has no paid plans: nothing to celebrate or sell.
  }

  showSuperDemoModal = () => {
    // Substandard Notes does not ship the Super Editor.
  }

  public closePremiumAlert() {
    this.premiumAlertType = undefined
  }

  private isEntitledToFiles(): boolean {
    // Substandard Notes does not offer Files.
    return false
  }

  private isEntitledToFolders(): boolean {
    // Substandard Notes uses flat tags only: no nesting/folders.
    return false
  }

  private isEntitledToSmartViews(): boolean {
    // Substandard Notes is plain text + flat tags: no smart views.
    return false
  }

  isVaultsEnabled(): boolean {
    // Substandard Notes hides vaults in the UI; the key-system engine stays parked.
    return false
  }

  private isEntitledToScrollToBottom(): boolean {
    return true
  }

  private isEntitledToRestoreEditorPosition(): boolean {
    return true
  }

  toggleLocalization(): void {
    this.features.toggleExperimentalFeature(NativeFeatureIdentifier.TYPES.Localization)
  }

  isLocalizationEnabled(): boolean {
    return this.features.isExperimentalFeatureEnabled(NativeFeatureIdentifier.TYPES.Localization)
  }

  isEntitledToSharedVaults(): boolean {
    // Substandard Notes hides vaults in the UI; shared vaults stay unavailable.
    return false
  }

  isSearchEnhancementsEnabled(): boolean {
    return true
  }

  isUniversalSearchEnabled(): boolean {
    return true
  }
}
