import { MigrationInterface, QueryRunner } from 'typeorm'

export class AddSharedVaultUpdatedAtIndex1696000000000 implements MigrationInterface {
  name = 'AddSharedVaultUpdatedAtIndex1696000000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE INDEX `index_items_on_shared_vault_uuid_and_updated_at_timestamp` ON `items` (`shared_vault_uuid`, `updated_at_timestamp`)',
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX `index_items_on_shared_vault_uuid_and_updated_at_timestamp` ON `items`')
  }
}
