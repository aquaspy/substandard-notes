import { FeaturesClientInterface, FeatureStatus } from '@standardnotes/services'
import {
  ApplicationEvent,
  InternalEventBusInterface,
  InternalFeature,
  InternalFeatureService,
  RoleName,
} from '@standardnotes/snjs'
import { FeaturesController } from './FeaturesController'

describe('FeaturesController', () => {
  let features: jest.Mocked<Pick<FeaturesClientInterface, 'getFeatureStatus' | 'hasRole'>>
  let controller: FeaturesController

  beforeEach(() => {
    features = {
      getFeatureStatus: jest.fn().mockReturnValue(FeatureStatus.Entitled),
      hasRole: jest.fn().mockReturnValue(false),
    }
    const eventBus = { addEventHandler: jest.fn() } as unknown as InternalEventBusInterface
    controller = new FeaturesController(features as unknown as FeaturesClientInterface, eventBus)
  })

  afterEach(() => {
    controller.deinit()
  })

  it('enables universal search', () => {
    expect(controller.isUniversalSearchEnabled()).toBe(true)
  })

  it('keeps shared vaults disabled', () => {
    expect(controller.isEntitledToSharedVaults()).toBe(false)
  })

  it('keeps restore cursor position and scroll to bottom available for every role', async () => {
    const rolesChanged = { type: ApplicationEvent.UserRolesChanged, payload: {} }
    expect(controller.hasRestoreEditorPosition).toBe(true)
    expect(controller.hasScrollToBottom).toBe(true)

    features.hasRole.mockImplementation((role) => role.value === RoleName.NAMES.InternalTeamUser)
    await controller.handleEvent(rolesChanged)
    expect(controller.hasRestoreEditorPosition).toBe(true)
    expect(controller.hasScrollToBottom).toBe(true)

    features.hasRole.mockReturnValue(false)
    await controller.handleEvent(rolesChanged)
    expect(controller.hasRestoreEditorPosition).toBe(true)
    expect(controller.hasScrollToBottom).toBe(true)
  })
})
