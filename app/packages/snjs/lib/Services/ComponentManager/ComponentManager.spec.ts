import { PreferencesService } from '../Preferences/PreferencesService'
import { GenericItem, Environment, Platform, UIFeature } from '@standardnotes/models'
import { FindNativeTheme, NativeFeatureIdentifier } from '@standardnotes/features'
import {
  InternalEventBusInterface,
  AlertService,
  DeviceInterface,
  MutatorClientInterface,
  ItemManagerInterface,
  SyncServiceInterface,
  PreferenceServiceInterface,
  FeatureStatus,
  LocalPrefKey,
} from '@standardnotes/services'
import { ItemManager } from '@Lib/Services/Items/ItemManager'
import { FeaturesService } from '@Lib/Services/Features/FeaturesService'
import { ComponentManager } from './ComponentManager'
import { SyncService } from '../Sync/SyncService'
import { LoggerInterface } from '@standardnotes/utils'

describe('featuresService', () => {
  let items: ItemManagerInterface
  let mutator: MutatorClientInterface
  let features: FeaturesService
  let alerts: AlertService
  let sync: SyncServiceInterface
  let prefs: PreferenceServiceInterface
  let eventBus: InternalEventBusInterface
  let device: DeviceInterface
  let logger: LoggerInterface
  let localValues: Map<string, unknown>

  const createManager = (environment: Environment, platform: Platform) => {
    const manager = new ComponentManager(
      items,
      mutator,
      sync,
      features,
      prefs,
      alerts,
      environment,
      platform,
      device,
      logger,
      eventBus,
    )

    return manager
  }

  beforeEach(() => {
    global.window = {
      addEventListener: jest.fn(),
      attachEvent: jest.fn(),
    } as unknown as Window & typeof globalThis
    logger = {} as jest.Mocked<LoggerInterface>
    logger.info = jest.fn()

    sync = {} as jest.Mocked<SyncService>
    sync.sync = jest.fn()

    items = {} as jest.Mocked<ItemManager>
    items.getItems = jest.fn().mockReturnValue([])
    items.addObserver = jest.fn()

    mutator = {} as jest.Mocked<MutatorClientInterface>
    mutator.createItem = jest.fn()
    mutator.changeComponent = jest.fn().mockReturnValue({} as jest.Mocked<GenericItem>)
    mutator.setItemsToBeDeleted = jest.fn()
    mutator.changeItem = jest.fn()
    mutator.changeFeatureRepo = jest.fn()

    features = {} as jest.Mocked<FeaturesService>
    features.getFeatureStatus = jest.fn().mockReturnValue(FeatureStatus.Entitled)

    localValues = new Map()
    prefs = {} as jest.Mocked<PreferencesService>
    prefs.addEventObserver = jest.fn()
    prefs.getLocalValue = jest.fn((key: string, fallback: unknown) =>
      localValues.has(key) ? localValues.get(key) : fallback,
    )
    prefs.setLocalValue = jest.fn((key: string, value: unknown) => {
      localValues.set(key, value)
    })

    alerts = {} as jest.Mocked<AlertService>
    alerts.confirm = jest.fn()
    alerts.alert = jest.fn()

    eventBus = {} as jest.Mocked<InternalEventBusInterface>
    eventBus.publish = jest.fn()

    device = {} as jest.Mocked<DeviceInterface>
  })

  it('should create manager', () => {
    const manager = createManager(Environment.Web, Platform.MacWeb)

    expect(manager).toBeDefined()
  })

  const themeFeature = (identifier: string) => new UIFeature(FindNativeTheme(identifier)!)

  const activeThemeIds = () => localValues.get(LocalPrefKey.ActiveThemes) as string[]

  it('toggleTheme switches color themes atomically and keeps layerable themes', async () => {
    const manager = createManager(Environment.Web, Platform.MacWeb)
    localValues.set(LocalPrefKey.ActiveThemes, [
      NativeFeatureIdentifier.TYPES.DynamicTheme,
      NativeFeatureIdentifier.TYPES.DarkTheme,
    ])

    await manager.toggleTheme(themeFeature(NativeFeatureIdentifier.TYPES.MidnightTheme))

    expect(activeThemeIds()).toEqual([
      NativeFeatureIdentifier.TYPES.DynamicTheme,
      NativeFeatureIdentifier.TYPES.MidnightTheme,
    ])
    expect(prefs.setLocalValue).toHaveBeenCalledTimes(1)
    expect(prefs.setLocalValue).toHaveBeenCalledWith(LocalPrefKey.ActiveThemes, [
      NativeFeatureIdentifier.TYPES.DynamicTheme,
      NativeFeatureIdentifier.TYPES.MidnightTheme,
    ])
  })

  it('two rapid toggleTheme calls leave the last theme active', async () => {
    const manager = createManager(Environment.Web, Platform.MacWeb)
    localValues.set(LocalPrefKey.ActiveThemes, [NativeFeatureIdentifier.TYPES.DarkTheme])

    const first = manager.toggleTheme(themeFeature(NativeFeatureIdentifier.TYPES.MidnightTheme))
    const second = manager.toggleTheme(themeFeature(NativeFeatureIdentifier.TYPES.SolarizedDarkTheme))
    await Promise.all([first, second])

    expect(activeThemeIds()).toEqual([NativeFeatureIdentifier.TYPES.SolarizedDarkTheme])
  })

  it('toggleTheme adds a layerable theme without removing the color theme', async () => {
    const manager = createManager(Environment.Web, Platform.MacWeb)
    localValues.set(LocalPrefKey.ActiveThemes, [NativeFeatureIdentifier.TYPES.DarkTheme])

    await manager.toggleTheme(themeFeature(NativeFeatureIdentifier.TYPES.DynamicTheme))

    expect(activeThemeIds()).toEqual([
      NativeFeatureIdentifier.TYPES.DarkTheme,
      NativeFeatureIdentifier.TYPES.DynamicTheme,
    ])
  })

  it('toggleTheme deactivates only the toggled active theme', async () => {
    const manager = createManager(Environment.Web, Platform.MacWeb)
    localValues.set(LocalPrefKey.ActiveThemes, [
      NativeFeatureIdentifier.TYPES.DarkTheme,
      NativeFeatureIdentifier.TYPES.DynamicTheme,
    ])

    await manager.toggleTheme(themeFeature(NativeFeatureIdentifier.TYPES.DarkTheme))

    expect(activeThemeIds()).toEqual([NativeFeatureIdentifier.TYPES.DynamicTheme])
  })
})
