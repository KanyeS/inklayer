using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inklayer.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class StorageTracking : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "StorageLimitBytes",
                table: "Organizations",
                type: "INTEGER",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "StoredObjects",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    StorageKey = table.Column<string>(type: "TEXT", maxLength: 300, nullable: false),
                    Kind = table.Column<string>(type: "TEXT", maxLength: 32, nullable: false),
                    Size = table.Column<long>(type: "INTEGER", nullable: false),
                    ContentType = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                    OrganizationId = table.Column<Guid>(type: "TEXT", nullable: true),
                    ProjectId = table.Column<Guid>(type: "TEXT", nullable: true),
                    DocId = table.Column<Guid>(type: "TEXT", nullable: true),
                    AnnotationId = table.Column<Guid>(type: "TEXT", nullable: true),
                    UploadedByUserId = table.Column<Guid>(type: "TEXT", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StoredObjects", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_StoredObjects_AnnotationId",
                table: "StoredObjects",
                column: "AnnotationId");

            migrationBuilder.CreateIndex(
                name: "IX_StoredObjects_DocId",
                table: "StoredObjects",
                column: "DocId");

            migrationBuilder.CreateIndex(
                name: "IX_StoredObjects_Kind_Size",
                table: "StoredObjects",
                columns: new[] { "Kind", "Size" });

            migrationBuilder.CreateIndex(
                name: "IX_StoredObjects_OrganizationId_Size",
                table: "StoredObjects",
                columns: new[] { "OrganizationId", "Size" });

            migrationBuilder.CreateIndex(
                name: "IX_StoredObjects_StorageKey",
                table: "StoredObjects",
                column: "StorageKey",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "StoredObjects");

            migrationBuilder.DropColumn(
                name: "StorageLimitBytes",
                table: "Organizations");
        }
    }
}
