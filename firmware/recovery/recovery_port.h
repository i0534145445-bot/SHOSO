/* SPDX-License-Identifier: MIT */
#ifndef SHOSO_RECOVERY_PORT_H
#define SHOSO_RECOVERY_PORT_H
#include "recovery.h"
extern const rec_io player_rec_io;
void player_rec_watchdog_feed(void);
void player_rec_loader_init(void);
void player_rec_loader_poll(void);
int player_rec_begin(uint32_t addr, uint32_t length, uint32_t count);
int player_rec_commit(uint32_t addr, uint32_t length, uint32_t crc);
#endif
