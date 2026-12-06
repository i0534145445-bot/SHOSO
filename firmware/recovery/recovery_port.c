/* SPDX-License-Identifier: MIT */
#include <rtthread.h>
#include <finsh.h>
#include <board.h>
#include "bf0_hal.h"
#include "recovery_port.h"
#include "engine/dfu_engine_flash.h"
static int read_flash(uint32_t addr, void *buf, uint32_t n)
{ return dfu_ef_read(addr, buf, n) == DFU_ENGINE_ERR_NONE ? 0 : -1; }
static int erase_flash(uint32_t addr, uint32_t n)
{ return dfu_ef_erase(addr, n) == DFU_ENGINE_ERR_NONE ? 0 : -1; }
static int write_flash(uint32_t addr, const void *buf, uint32_t n)
{
    int ret;
    dfu_ef_cache_deinit();
    if (dfu_ef_cache_init(addr) != DFU_ENGINE_ERR_NONE) return -1;
    ret = dfu_ef_write(addr, buf, n) != DFU_ENGINE_ERR_NONE;
    if (dfu_ef_cache_flush() != DFU_ENGINE_ERR_NONE) ret = 1;
    dfu_ef_cache_deinit();
    return ret ? -1 : 0;
}
const rec_io player_rec_io = { read_flash, erase_flash, write_flash };
static WDT_HandleTypeDef watchdog;
void player_rec_watchdog_feed(void)
{
    watchdog.Instance = hwp_iwdt;
    HAL_WDT_Refresh(&watchdog);
}
#ifdef PLAYER_RECOVERY_LOADER
static rt_tick_t started, activity;
static int busy;
static void boot_player(void)
{
    uint32_t length;
    int candidate = rec_select(&player_rec_io, &length);
    HAL_Set_backup(RTC_BACKUP_NAND_OTA_DES, candidate ? length : 0);
    HAL_Set_backup(RTC_BAKCUP_OTA_FORCE_MODE, candidate ? REC_TICKET_B : REC_TICKET_A);
    HAL_PMU_Reboot();
    while (1) {}
}
void player_rec_loader_init(void)
{
    /* Bootloader arms IWDT only on application handoff. */
    watchdog.Instance = hwp_iwdt;
    __HAL_WDT_STOP(&watchdog);
    HAL_Set_backup(RTC_BAKCUP_OTA_FORCE_MODE, 0);
    HAL_Set_backup(RTC_BACKUP_NAND_OTA_DES, 0);
    started = activity = rt_tick_get(); busy = 0;
}
void player_rec_loader_poll(void)
{
    rt_tick_t now = rt_tick_get();
    /* Runs on the DFU main thread, never a timer/ISR racing a flash write. */
    if ((!busy && now - started >= rt_tick_from_millisecond(15000)) ||
        (busy && now - activity >= rt_tick_from_millisecond(60000))) boot_player();
}
int player_rec_begin(uint32_t addr, uint32_t length, uint32_t count)
{
    if (addr != REC_CANDIDATE_ADDR || count != 1 || length < 8 || length > REC_IMAGE_MAX) return -1;
    /* Durably forget B BEFORE its first erase, even when resuming. */
    if (rec_invalidate(&player_rec_io)) return -1;
    busy = 1; activity = rt_tick_get();
    return 0;
}
int player_rec_commit(uint32_t addr, uint32_t length, uint32_t crc)
{
    if (addr != REC_CANDIDATE_ADDR) return -1;
    dfu_ef_cache_deinit(); /* engine verify already flushed image */
    return rec_stage(&player_rec_io, length, crc);
}
void player_rec_activity(void) { activity = rt_tick_get(); }
#else
int player_rec_begin(uint32_t addr, uint32_t length, uint32_t count)
{ (void)addr; (void)length; (void)count; return -1; }
int player_rec_commit(uint32_t addr, uint32_t length, uint32_t crc)
{ (void)addr; (void)length; (void)crc; return -1; }
/* The application has no writable OTA transport: the separate loader owns it. */
static void player_recovery(void)
{
    HAL_Set_backup(RTC_BAKCUP_OTA_FORCE_MODE, REC_FORCE);
    HAL_PMU_Reboot();
}
MSH_CMD_EXPORT(player_recovery, Restart into independent BLE recovery window);
#endif
