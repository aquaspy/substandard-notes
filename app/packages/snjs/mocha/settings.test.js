import * as Factory from './lib/factory.js'

chai.use(chaiAsPromised)
const expect = chai.expect

const getOtpTokenForSecret = async (application, secret) => {
  return application.options.crypto.totpToken(secret, Date.now(), 6, 30)
}

describe('settings service', function () {
  this.timeout(Factory.ThirtySecondTimeout)

  const validSetting = SettingName.create(SettingName.NAMES.GoogleDriveBackupFrequency).getValue()
  const fakePayload = 'Im so meta even this acronym'
  const updatedFakePayload = 'is meta'

  let application
  let context

  beforeEach(async function () {
    localStorage.clear()
    context = await Factory.createAppContextWithFakeCrypto()

    await context.launch()

    application = context.application

    await Factory.registerUserToApplication({
      application: context.application,
      email: context.email,
      password: context.password,
    })
  })

  afterEach(async function () {
    await Factory.safeDeinit(application)
    localStorage.clear()
  })

  it('creates and reads a setting', async function () {
    await application.settings.updateSetting(validSetting, fakePayload)
    const responseCreate = await application.settings.getSetting(validSetting)
    expect(responseCreate).to.equal(fakePayload)
  })

  it('throws error on an invalid setting update', async function () {
    const invalidSetting = 'FAKE_SETTING'
    let caughtError = undefined
    try {
      await application.settings.updateSetting(invalidSetting, fakePayload)
    } catch (error) {
      caughtError = error
    }

    expect(caughtError).not.to.equal(undefined)
  })

  it('creates and lists settings', async function () {
    await application.settings.updateSetting(validSetting, fakePayload)
    const responseList = await application.settings.listSettings()
    expect(responseList.getSettingValue(validSetting)).to.eql(fakePayload)
  })

  it('creates and deletes a setting', async function () {
    await application.settings.updateSetting(validSetting, fakePayload)
    const responseCreate = await application.settings.getSetting(validSetting)
    expect(responseCreate).to.eql(fakePayload)

    await application.settings.deleteSetting(validSetting)
    const responseDeleted = await application.settings.listSettings()
    expect(responseDeleted.getSettingValue(validSetting)).to.not.be.ok
  })

  it('creates and updates a setting', async function () {
    await application.settings.updateSetting(validSetting, fakePayload)
    await application.settings.updateSetting(validSetting, updatedFakePayload)
    const responseUpdated = await application.settings.getSetting(validSetting)
    expect(responseUpdated).to.eql(updatedFakePayload)
  })

  it('reads a nonexistent setting', async () => {
    const setting = await application.settings.getSetting(validSetting)
    expect(setting).to.equal(undefined)
  })

  it('reads a nonexistent sensitive setting', async () => {
    const setting = await application.settings.getDoesSensitiveSettingExist(
      SettingName.create(SettingName.NAMES.MfaSecret).getValue(),
    )
    expect(setting).to.equal(false)
  })

  it('creates and reads a sensitive setting', async () => {
    const mfaSettingName = SettingName.create(SettingName.NAMES.MfaSecret).getValue()
    const secret = await application.mfa.generateMfaSecret()
    const totp = await getOtpTokenForSecret(application, secret)
    await application.settings.updateSetting(mfaSettingName, secret, true, totp)
    const setting = await application.settings.getDoesSensitiveSettingExist(mfaSettingName)
    expect(setting).to.equal(true)
  })

  it('creates and lists a sensitive setting', async () => {
    const mfaSettingName = SettingName.create(SettingName.NAMES.MfaSecret).getValue()
    const secret = await application.mfa.generateMfaSecret()
    const totp = await getOtpTokenForSecret(application, secret)
    await application.settings.updateSetting(mfaSettingName, secret, true, totp)
    await application.settings.updateSetting(
      SettingName.create(SettingName.NAMES.LogSessionUserAgent).getValue(),
      LogSessionUserAgentOption.Enabled,
    )
    const settings = await application.settings.listSettings()
    expect(settings.getSettingValue(SettingName.create(SettingName.NAMES.LogSessionUserAgent).getValue())).to.eql(
      LogSessionUserAgentOption.Enabled,
    )
    expect(settings.getSettingValue(SettingName.create(SettingName.NAMES.MfaSecret).getValue())).to.not.be.ok
  })

  it('reads a subscription setting', async () => {
    await context.activatePaidSubscriptionForUser()

    const setting = await application.settings.getSubscriptionSetting(
      SettingName.create(SettingName.NAMES.FileUploadBytesUsed).getValue(),
    )
    expect(setting).to.be.a('string')
  })
})
