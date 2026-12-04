using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inklayer.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class Features : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "FeatureId",
                table: "Docs",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "FeatureId",
                table: "Annotations",
                type: "TEXT",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "Audiences",
                columns: table => new
                {
                    ResourceType = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                    ResourceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    TeamId = table.Column<Guid>(type: "TEXT", nullable: false),
                    OrganizationId = table.Column<Guid>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Audiences", x => new { x.ResourceType, x.ResourceId, x.TeamId });
                    table.ForeignKey(
                        name: "FK_Audiences_Teams_TeamId",
                        column: x => x.TeamId,
                        principalTable: "Teams",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ProductFeatures",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    ProjectId = table.Column<Guid>(type: "TEXT", nullable: false),
                    OrganizationId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Name = table.Column<string>(type: "TEXT", maxLength: 100, nullable: false),
                    UrlPatterns = table.Column<string>(type: "TEXT", maxLength: 25050, nullable: false),
                    RepoPaths = table.Column<string>(type: "TEXT", maxLength: 25050, nullable: false),
                    IsRestricted = table.Column<bool>(type: "INTEGER", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ProductFeatures", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ProductFeatures_Projects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "Projects",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Docs_FeatureId",
                table: "Docs",
                column: "FeatureId");

            migrationBuilder.CreateIndex(
                name: "IX_Annotations_FeatureId",
                table: "Annotations",
                column: "FeatureId");

            migrationBuilder.CreateIndex(
                name: "IX_Audiences_OrganizationId",
                table: "Audiences",
                column: "OrganizationId");

            migrationBuilder.CreateIndex(
                name: "IX_Audiences_TeamId",
                table: "Audiences",
                column: "TeamId");

            migrationBuilder.CreateIndex(
                name: "IX_ProductFeatures_OrganizationId",
                table: "ProductFeatures",
                column: "OrganizationId");

            migrationBuilder.CreateIndex(
                name: "IX_ProductFeatures_ProjectId",
                table: "ProductFeatures",
                column: "ProjectId");

            migrationBuilder.AddForeignKey(
                name: "FK_Annotations_ProductFeatures_FeatureId",
                table: "Annotations",
                column: "FeatureId",
                principalTable: "ProductFeatures",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);

            migrationBuilder.AddForeignKey(
                name: "FK_Docs_ProductFeatures_FeatureId",
                table: "Docs",
                column: "FeatureId",
                principalTable: "ProductFeatures",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Annotations_ProductFeatures_FeatureId",
                table: "Annotations");

            migrationBuilder.DropForeignKey(
                name: "FK_Docs_ProductFeatures_FeatureId",
                table: "Docs");

            migrationBuilder.DropTable(
                name: "Audiences");

            migrationBuilder.DropTable(
                name: "ProductFeatures");

            migrationBuilder.DropIndex(
                name: "IX_Docs_FeatureId",
                table: "Docs");

            migrationBuilder.DropIndex(
                name: "IX_Annotations_FeatureId",
                table: "Annotations");

            migrationBuilder.DropColumn(
                name: "FeatureId",
                table: "Docs");

            migrationBuilder.DropColumn(
                name: "FeatureId",
                table: "Annotations");
        }
    }
}
